# Tests

## How to run

```
pip install -r requirements_test.txt
ruff check custom_components tests
pytest -q
```

Integration tests use `pytest-homeassistant-custom-component` (`hass`
fixture). Every test that sets up an entry requests `mock_upstream`
(`tests/conftest.py`), so the suite never touches the network: it replaces
every sensor with a `FakeSource` that starts connected and that a test feeds
by hand (`mock_upstream["Study"].feed((track_id, x, y))`, `set_connected`).

`test_coordinator.py` uses an invented study with one sensor whose
coordinates are the plan's and a 1 x 1 m desk; Alex sits down, lies still or
walks away while time is advanced with `freezer`.

`test_recording.py` records that scene (with a witness and a door contact)
through the actions into a temporary config folder, then replays the file
with `scripts/replay.py --compare`. Its sensor and place have ids that differ
from their names, so a name that leaks into the file is found.

`test_connection.py` uses the same study with a saved state. Sources can
start disconnected (`mock_upstream.connect_on_start = False`), connect late,
go offline or send unreadable data (`set_unreadable`); the entities' state
history shows that an empty place never turns *off* meanwhile. One test runs
the real Shelly source against the fake device of `test_source_shelly.py`.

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
| `test_all_sensors_offline_*`, `test_another_sensor_*` | All covering sensors go offline; one of two goes offline | All offline: unknown, then the old count; one offline: the other goes on |
| `test_a_bed_is_counted_*`, `test_a_passer_by_*`, `test_while_a_sensor_is_missing_*` | One of two sensors fails while Alex gets in and out; Sam appears at the edge of a bed Alex sleeps in | The sensor that is left counts; a track from the edge frees nothing while a sensor is missing, one seen inside does |
| `test_a_failed_sensor_does_not_cut_*`, `test_after_a_start_nothing_*` | One sensor fails or flaps while Alex sits still; one never connects | Emergency exit, elsewhere and nobody home at their normal time; unknown while waiting, then its own state |
| `test_without_saved_state_*`, `test_saved_state_*` | Start with and without a snapshot | Unknown until seen or the exit time; a snapshot restores the count |
| `test_release_delay_*` | Alex leaves the bed and comes back within the delay | Never published empty; without return, published empty after the delay |
| `test_a_new_place_*`, `test_a_lost_state_*`, `test_the_ten_minutes_*`, `test_the_engine_knows_*` | A place that never had a state, nobody comes; a witness, an offline or a waiting sensor in between | Empty after 10 quiet minutes (or a shorter exit time), also across a restart; a lost state still waits for the exit time |

`steps()` turns a scene into engine steps in sensor coordinates, with a bias
per sensor so two sensors disagree like real ones, and `run_engine()` replays
them. The scenes of `test_engine_floor.py` use an invented floor of 10 x 6 m
with a sensor in each lower corner, a desk and a bed for two:

| Scene | What happens | What it proves |
|---|---|---|
| `test_closed_door_*`, `test_opened_door_*` | Alex is seen for 10 s in the hall and lies there unseen for 3 h | Closed door holds; opening empties at once or 5 min after the last sighting |
| `test_door_closed_after_someone_left_*` | Alex leaves, then the door closes | A door closed with nobody seen behind it does not hold |
| `test_without_a_closed_door_*` | Same, door open or unknown | Empty 5 min after the last sighting |
| `test_an_occupied_place_*`, `test_nobody_home_*`, `test_emergency_exit_*` | Alex at the desk; `home` 0 with a closed door | A place holds the floor; `nobody_home` 10 min after the last sighting; the floor's exit time |
| `test_all_sensors_offline_*`, `test_one_of_two_*`, `test_an_unknown_place_*` | All or one sensor goes offline; start without a saved state | All offline: empty becomes unknown, occupied stays; one offline: empty stays empty |
| `test_a_place_whose_only_sensor_failed` | The bed's only sensor fails, the bed occupied or empty | Floor unknown only when the bed may hold somebody (`maybe`) |
| `test_a_hold_that_runs_out_*`, `test_nobody_home_ends_*` | All sensors offline for 10 min after Alex was seen | Occupied, unknown, the 5 min again from the first sensor back; `nobody_home` still ends a door hold |
| `test_count_*`, `test_two_seen_at_once_*` | Sam in bed unseen, Alex at the desk | Sum of places, at most `home`, at least the number seen |
| `test_count_is_steady_*`, `test_a_short_second_*`, `test_two_tracks_*` | Sam is seen with gaps; a 5 s ghost; two tracks 0.9 m apart | The count rises once and falls once; neither ghost nor echo is a person |
| `test_two_sensors_*`, `test_replay_*`, `test_snapshot_*` | Sam goes to bed, Alex works and leaves; sensors 0.6 m apart | Right counts at every checkpoint, identical replays, a snapshot goes on |
| `test_a_day_with_four_people_*` | Four people repeat an hour for 24 h | The engine replays a day well under 60 s |

The scenes of `test_engine_rooms.py` feed tracks straight into `Rooms`: an
invented study (sensors `s1`, `s2`), hall (`h`) and bedroom (`b`) side by side,
each 4 x 4 m, and a bed whose state the test sets:

| Scene | What happens | What it proves |
|---|---|---|
| `test_walking_through_*`, `test_someone_lost_*`, `test_a_room_has_its_own_hold` | Alex crosses the study in 2 s; Alex stays 30 s and is lost | Not occupied; occupied 5 min (or `hold_s`) after the last steady sighting, then `timeout` |
| `test_a_path_into_another_room_*`, `test_somebody_else_still_seen_*` | Alex walks into the hall, Sam stays in the study and sits unseen | Empty 3 s later with `path_out`; with Sam seen the hold goes on |
| `test_a_place_holds_*`, `test_when_the_place_empties_*` | Alex in bed unseen for an hour, Sam leaves the bedroom | The place holds the room against a path out |
| `test_a_reflection_*`, `test_crossing_the_edge_*`, `test_a_track_outside_*` | A 5 s ghost; Alex 0.2 m across the edge and back; outside every room | Holds nothing; keeps its room; in no room beyond the margin |
| `test_one_of_two_sensors_*`, `test_an_empty_room_is_unknown`, `test_somebody_seen_or_*`, `test_a_room_seen_only_*` | One, both or a waiting sensor; a place with `maybe`; no sensor | The other sensor decides, ends by time; unknown only when empty; other rooms' sensors do not matter |
| `test_somebody_seen_only_by_the_failed_sensor_*` | Sam seen only by `s2`, which fails; Alex walks into the hall | The study stays occupied until the 5 min are over |
| `test_the_only_sensor_offline_*` | The study's only sensor is offline for 10 min | Occupied, unknown, then `recent` for 5 min; never empty before |
| `test_two_rooms_can_count_*`, `test_count_*` | Alex changes rooms; two in bed, `home` 1, two seen | Both rooms count one for a moment; count as for the floor |
| `test_the_snapshot_*`, `test_a_broken_part_*`, `test_a_room_without_*` | Restart during a hold; broken or missing snapshots | The hold goes on; no position or track; broken parts are ignored |

The scenes of `test_engine_coverage.py` use an invented study (6 x 5 m) seen by
sensors `a` and `b`, with a desk of 1 x 1 m. Each person says which sensors see
them; the `Coverage` tests feed sightings straight in:

| Scene | What happens | What it proves |
|---|---|---|
| `test_the_only_sensor_that_sees_the_desk_fails` | Alex sits at the desk for 700 s, seen by `a` only; `a` fails for 1300 s | Only `a` covers; the desk is unknown with `maybe`, also after its exit time, the floor too; back with the old count |
| `test_the_other_sensor_fails_*`, `test_both_see_*`, `test_before_600_s_*` | `b` fails; both see Alex; `a` fails after 500 s | The desk goes on; with both or before 600 s both cover |
| `test_a_share_of_5_percent_*`, `test_no_sensor_*_missing`, `test_halving_*`, `test_a_blocked_view_*` | Shares of 4 and 5 %; `a` offline for hours; 72 000 steps and more | 5 % covers; sums stand still; halving keeps shares, a blocked view drops out, a new one comes in |
| `test_a_restart_*`, `test_a_changed_setup_*`, `test_a_missing_or_broken_*`, `test_the_snapshot_holds_*` | Restarts with the same, a changed or a broken setup | The sums go on or start again; no coordinate, no time |
| `test_the_same_states_as_before` | A floor with one sensor and an outage; two without | The same states as with every sensor covering |
