# Tests

## How to run

```
pip install -r requirements_test.txt
ruff check custom_components tests
pytest -q
```

Integration tests use `pytest-homeassistant-custom-component` (`hass`
fixture). Every test that sets up an entry requests `mock_upstream`
(`tests/conftest.py`), so the suite never touches the network.

## Fixtures

Scenes in `tests/fixtures/` are **synthetic**: invented rooms and people,
written by hand or by a small generator. Recordings of real homes show daily
routines and never enter this repo (ADR-0003). The message format follows
what was measured in `docs/upstream.md`.

Add a row in the same PR: what happens in the scene and what it proves.

| Fixture | What happens | What it proves |
|---|---|---|
| _none yet_ | | |

## Generated scenes

`tests/scenes.py` builds scenes in code: invented people stand, walk and
vanish, one position per second, and `run()` steps them through the tracker
and a place. The scenes of `test_engine_places.py` use an invented desk
(1 x 1 m) and bed (2 x 2 m):

| Scene | What happens | What it proves |
|---|---|---|
| `test_sitting_unseen_is_held` | Alex sits at the desk, is not seen for 10 min, is seen again | Occupied throughout, `held` in between |
| `test_walking_past_is_never_occupied` | Alex walks across the desk | Two seconds inside do not count |
| `test_path_out_empties_after_twenty_seconds` | Alex gets up and walks away | Empty 20 s after the last sighting inside, `path_out` |
| `test_standing_up_at_the_edge_is_a_path_out` | Alex sits unseen, appears at the edge as a new track, walks away | A track that starts at the edge comes from inside |
| `test_one_of_two_leaves_the_bed_and_comes_back` | Two people in bed, Sam gets up and comes back | Count 2 to 1 to 2, occupied throughout |
| `test_elsewhere` | Sam walks past, later Alex and Sam are both seen away | `home` 2 empties it (`elsewhere`), `home` unknown does not |
| `test_witness_*` | A witness is on while Alex is unseen and leaves | Held past the exit time and a path out; never starts occupancy |
| `test_emergency_exit`, `test_nobody_home_*` | Alex leaves unseen; `home` is 0 while Alex is seen | Emergency exit; `nobody_home` only 60 s after the last sighting |
| `test_offline_*`, `test_another_sensor_*` | A covering sensor goes offline | Unknown, then the old count; another sensor seeing someone keeps it occupied |
| `test_without_saved_state_*`, `test_saved_state_*` | Start with and without a snapshot | Unknown until seen or the exit time; a snapshot restores the count |
| `test_release_delay_*` | Alex leaves the bed and comes back within the delay | Never published empty; without return, published empty after the delay |
