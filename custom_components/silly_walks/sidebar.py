"""The sidebar entry of users who are switched off (ADR-0015).

The panel is registered for everybody. Home Assistant keeps each user's hidden
pages in the user's store (`async_user_store`, key `sidebar`, field
`hiddenPanels`), the list *Edit sidebar* writes. That is no public interface:
this is comfort, not protection (the lock is in `viewers.py`), and a failure
only warns.

Rules:

- Only the own address is added or removed, never another entry, and
  `panelOrder` stays.
- Hidden once per user. What the user does afterwards stays, and a page the
  user hid before is never shown again by Silly Walks.
- While the server has no list for a user, nothing is written and the
  browser's own list is waited for (`silly_walks/sidebar`): writing a list
  first would bring every page the user hid back.
- A list created here that is empty again is removed, key and all.
- Marks `{ours, created}` per user live in a store of their own.
- No user id or name goes into a log.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from typing import Any

import voluptuous as vol
from homeassistant.auth import EVENT_USER_ADDED, EVENT_USER_REMOVED, EVENT_USER_UPDATED
from homeassistant.components import websocket_api
from homeassistant.components.frontend.storage import UserStore, async_user_store
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers.storage import Store

from .const import DOMAIN
from .viewers import is_switched_off

_LOGGER = logging.getLogger(__name__)

COMMAND_SIDEBAR = f"{DOMAIN}/sidebar"
STORE_KEY = f"{DOMAIN}.sidebar"
STORE_VERSION = 1
_DATA_KEY = f"{DOMAIN}_sidebar"

USER_STORE_KEY = "sidebar"
HIDDEN_FIELD = "hiddenPanels"
MAX_KNOWN = 200
MAX_ADDRESS = 255


@dataclass
class _State:
    store: Store[dict[str, Any]]
    marks: dict[str, dict[str, bool]]
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


@callback
def async_setup_sidebar(hass: HomeAssistant) -> None:
    """Register the command and follow the users; once per run, from
    `async_setup`."""
    websocket_api.async_register_command(hass, ws_sidebar)

    async def _changed(_event: Event) -> None:
        await async_sync(hass)

    for event in (EVENT_USER_ADDED, EVENT_USER_UPDATED, EVENT_USER_REMOVED):
        hass.bus.async_listen(event, _changed)


async def _state(hass: HomeAssistant) -> _State:
    if (state := hass.data.get(_DATA_KEY)) is None:
        store: Store[dict[str, Any]] = Store(hass, STORE_VERSION, STORE_KEY)
        loaded = await store.async_load()
        raw = loaded.get("users") if isinstance(loaded, dict) else None
        marks: dict[str, dict[str, bool]] = {}
        if isinstance(raw, dict):
            for uid, mark in raw.items():
                if isinstance(uid, str) and isinstance(mark, dict):
                    marks[uid] = {
                        "ours": mark.get("ours") is True,
                        "created": mark.get("created") is True,
                    }
        state = hass.data.setdefault(_DATA_KEY, _State(store, marks))
    return state


def _hidden(store: UserStore) -> list[str] | None:
    """The user's hidden pages; None while the server has no list."""
    value = store.data.get(USER_STORE_KEY)
    hidden = value.get(HIDDEN_FIELD) if isinstance(value, dict) else None
    if not isinstance(hidden, list):
        return None
    return [item for item in hidden if isinstance(item, str)]


async def _write(store: UserStore, hidden: list[str]) -> None:
    value = store.data.get(USER_STORE_KEY)
    value = dict(value) if isinstance(value, dict) else {}
    value[HIDDEN_FIELD] = hidden
    await store.async_set_item(USER_STORE_KEY, value)


async def _drop_key(store: UserStore) -> None:
    """Remove the key and all; the store has no call for it. The subscribers
    (an open browser) are told as `async_set_item` does."""
    store.data.pop(USER_STORE_KEY, None)
    await store._store.async_save(store.data)  # noqa: SLF001
    for key in (None, USER_STORE_KEY):
        for notify in list(store.subscriptions.get(key, [])):
            notify()


async def _hide(
    hass: HomeAssistant,
    state: _State,
    uid: str,
    known: list[str] | None,
) -> None:
    """Hide the page of one user who is switched off, once."""
    if uid in state.marks:
        return
    store = await async_user_store(hass, uid)
    hidden = _hidden(store)
    created = False
    if hidden is None:
        if known is None:
            return
        hidden, created = known, True
    if DOMAIN in hidden:
        # The user hid it before: theirs, never shown by us.
        if created:
            await _write(store, hidden)
        state.marks[uid] = {"ours": False, "created": created}
        return
    await _write(store, [*hidden, DOMAIN])
    state.marks[uid] = {"ours": True, "created": created}


async def _restore(hass: HomeAssistant, state: _State, uid: str) -> None:
    """Take the own address out again; a list created here and empty again
    goes with its key."""
    mark = state.marks[uid]
    if mark["ours"]:
        store = await async_user_store(hass, uid)
        hidden = _hidden(store)
        if hidden is not None and DOMAIN in hidden:
            remaining = [item for item in hidden if item != DOMAIN]
            value = store.data.get(USER_STORE_KEY)
            if mark["created"] and not remaining and set(value) == {HIDDEN_FIELD}:
                await _drop_key(store)
            else:
                await _write(store, remaining)
    del state.marks[uid]


async def _save(state: _State) -> None:
    await state.store.async_save({"users": state.marks})


async def _sync(
    hass: HomeAssistant,
    state: _State,
    only: str | None = None,
    known: list[str] | None = None,
) -> None:
    users = {
        user.id: user
        for user in await hass.auth.async_get_users()
        if not user.system_generated
    }
    before = {uid: dict(mark) for uid, mark in state.marks.items()}
    failed = False
    for uid in [*users, *(uid for uid in state.marks if uid not in users)]:
        if only is not None and uid != only:
            continue
        user = users.get(uid)
        try:
            if user is None:
                # A user who is gone needs nothing put back.
                state.marks.pop(uid, None)
            elif is_switched_off(hass, user):
                await _hide(hass, state, uid, known)
            elif uid in state.marks:
                await _restore(hass, state, uid)
        except Exception:  # noqa: BLE001 - comfort only, tried again at the next sync
            failed = True
    if failed:
        _LOGGER.warning("Could not update the sidebar of a user; tried again later")
    if state.marks != before:
        try:
            await _save(state)
        except Exception:  # noqa: BLE001
            _LOGGER.warning("Could not save which sidebar entries were hidden")


async def async_sync(hass: HomeAssistant) -> None:
    """Bring the sidebar of every user in line with who is switched off. Never
    raises: it runs inside setup and commands."""
    if not hass.config_entries.async_entries(DOMAIN):
        return
    try:
        state = await _state(hass)
        async with state.lock:
            await _sync(hass, state)
    except Exception:  # noqa: BLE001
        _LOGGER.warning("Could not update the sidebar; tried again later")


async def async_unhide_all(hass: HomeAssistant) -> None:
    """Every entry taken out comes back; then the store goes. With the last
    entry."""
    try:
        state = await _state(hass)
        async with state.lock:
            for uid in list(state.marks):
                try:
                    await _restore(hass, state, uid)
                except Exception:  # noqa: BLE001
                    _LOGGER.warning("Could not put back the sidebar of a user")
            await state.store.async_remove()
            state.marks.clear()
    except Exception:  # noqa: BLE001
        _LOGGER.warning("Could not put back the sidebar entries")


def _known(value: Any) -> list[str] | None:
    """The browser's own list, or None when it is not one (or too long)."""
    if not isinstance(value, list) or len(value) > MAX_KNOWN:
        return None
    found: list[str] = []
    for item in value:
        if isinstance(item, str) and len(item) <= MAX_ADDRESS and item not in found:
            found.append(item)
    return found


@websocket_api.websocket_command(
    {vol.Required("type"): COMMAND_SIDEBAR, vol.Optional("known"): object}
)
@websocket_api.async_response
async def ws_sidebar(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """The browser's hidden pages, for the user who sent them. Open to every
    signed-in user, acts only on its sender, and answers `{}` whatever
    happens."""
    try:
        user = connection.user
        if (
            user is not None
            and not user.system_generated
            and hass.config_entries.async_entries(DOMAIN)
        ):
            state = await _state(hass)
            async with state.lock:
                await _sync(hass, state, only=user.id, known=_known(msg.get("known")))
    except Exception:  # noqa: BLE001
        _LOGGER.warning("Could not take over the sidebar list of a browser")
    connection.send_result(msg["id"], {})
