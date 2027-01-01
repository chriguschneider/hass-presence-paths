/** Card texts. Every language has the keys of `en`. */
export const TEXTS = {
  en: {
    no_floor: 'Choose a floor in the card settings.',
    version:
      'The card and the integration have different versions. Reload the browser. ' +
      'If that does not help, restart Home Assistant.',
    gone: 'The floor is not available. Trying again in 5 s.',
    error: 'No connection to the floor. Trying again in 5 s.',
    unauthorized: 'You may not see this floor.',
    legend_person: 'Person',
    legend_held: 'Not seen, still there',
    legend_occupied: 'Occupied place',
    legend_room_occupied: 'Occupied room',
    legend_unknown: 'Unknown: no sensor available, just started, or a new place',
    legend_sensor: 'Sensor and its direction',
    aria_floor: 'Plan of {floor}.',
    aria_nobody: 'Nobody seen.',
    aria_one: '1 person seen.',
    aria_many: '{count} people seen.',
    aria_rooms_occupied: 'Occupied rooms: {rooms}.',
    aria_no_room_occupied: 'No room occupied.',
    aria_rooms_unknown: 'Unknown rooms: {rooms}.',
    aria_occupied: 'Occupied: {places}.',
    aria_none_occupied: 'No place occupied.',
    aria_unknown: 'Unknown: {places}.',
    aria_floor_unknown: 'Whether somebody is on the floor is unknown.',
    room_gone: 'The room of this card no longer exists. Choose another one in the card settings.',
    room_elsewhere: 'The room of this card is not on this floor.',
    field_floor: 'Floor',
    field_room: 'Room',
    field_title: 'Title',
    field_view: 'First view',
    room_option_gone: 'Room no longer exists',
    form_unavailable: 'The form could not be loaded. Edit the card in the code editor.',
    views: 'Views',
    view_live: 'Live',
    view_heat_map: 'Heat map',
    view_coverage: 'Coverage',
    layer_stay: 'Stayed',
    layer_walk: 'Walked',
    walked_through: 'walked through',
    since: 'since {date}',
    moved_since:
      'A sensor was moved since {date}. Part of this picture is from its old position. ' +
      "The floor's button Delete heat map starts it again.",
    moved:
      'A sensor was moved. Part of this picture is from its old position. ' +
      "The floor's button Delete heat map starts it again.",
    coverage_1: 'Seen by 1 sensor',
    coverage_2: 'by 2',
    coverage_3: 'by 3 or more',
    coverage_sensor: 'Seen by {sensor}',
    coverage_hint: 'Tap a sensor to see only what it sees.',
    coverage_rooms:
      'The part of the drawn area where somebody has been seen so far. ' +
      'Nobody walks on furniture, so it stays below 100 %.',
    coverage_room: '{room}: {percent} % so far seen',
    coverage_room_sensor: '{sensor} {percent} %',
    coverage_no_sensor: '{room}: No sensor sees this room.',
    heat_off: "The heat map is off: switch it on under the floor's Reconfigure.",
    heat_empty: 'Nothing has been collected yet.',
    heat_error: 'The heat map could not be loaded.',
    duration_s: '{n} s',
    duration_min: '{n} min',
    duration_h: '{n} h',
    duration_d: '{n} d',
    aria_longest: 'Longest stay: {place}, {duration}.',
    aria_longest_outside: 'Longest stay outside every place: {duration}.',
    aria_walked: 'Walked through, no long stay.',
    aria_coverage: 'Seen by: {sensors}.',
  },
  de: {
    no_floor: 'Wähle in den Karten-Einstellungen ein Stockwerk.',
    version:
      'Karte und Integration haben verschiedene Versionen. Lade den Browser neu. ' +
      'Hilft das nicht, starte Home Assistant neu.',
    gone: 'Das Stockwerk ist nicht erreichbar. Neuer Versuch in 5 s.',
    error: 'Keine Verbindung zum Stockwerk. Neuer Versuch in 5 s.',
    unauthorized: 'Du darfst dieses Stockwerk nicht sehen.',
    legend_person: 'Person',
    legend_held: 'Nicht gesehen, noch da',
    legend_occupied: 'Belegter Ort',
    legend_room_occupied: 'Belegter Raum',
    legend_unknown: 'Unbekannt: kein Sensor verfügbar, gerade gestartet oder ein neuer Ort',
    legend_sensor: 'Sensor und seine Richtung',
    aria_floor: 'Plan von {floor}.',
    aria_nobody: 'Niemand gesehen.',
    aria_one: '1 Person gesehen.',
    aria_many: '{count} Personen gesehen.',
    aria_rooms_occupied: 'Belegte Räume: {rooms}.',
    aria_no_room_occupied: 'Kein Raum belegt.',
    aria_rooms_unknown: 'Unbekannte Räume: {rooms}.',
    aria_occupied: 'Belegt: {places}.',
    aria_none_occupied: 'Kein Ort belegt.',
    aria_unknown: 'Unbekannt: {places}.',
    aria_floor_unknown: 'Ob jemand auf dem Stockwerk ist, ist unbekannt.',
    room_gone:
      'Den Raum dieser Karte gibt es nicht mehr. Wähle in den Karten-Einstellungen einen anderen.',
    room_elsewhere: 'Der Raum dieser Karte liegt nicht auf diesem Stockwerk.',
    field_floor: 'Stockwerk',
    field_room: 'Raum',
    field_title: 'Titel',
    field_view: 'Erste Ansicht',
    room_option_gone: 'Raum gibt es nicht mehr',
    form_unavailable: 'Das Formular konnte nicht geladen werden. Bearbeite die Karte im Code-Editor.',
    views: 'Ansichten',
    view_live: 'Live',
    view_heat_map: 'Heatmap',
    view_coverage: 'Abdeckung',
    layer_stay: 'Aufenthalt',
    layer_walk: 'Durchgang',
    walked_through: 'durchgegangen',
    since: 'seit {date}',
    // The button's name as in translations/de.json.
    moved_since:
      'Seit {date} wurde ein Sensor verschoben. Ein Teil dieses Bildes stammt von seiner ' +
      'alten Position. Der Knopf «Heatmap löschen» des Geschosses beginnt neu.',
    moved:
      'Ein Sensor wurde verschoben. Ein Teil dieses Bildes stammt von seiner alten ' +
      'Position. Der Knopf «Heatmap löschen» des Geschosses beginnt neu.',
    coverage_1: 'Von 1 Sensor gesehen',
    coverage_2: 'von 2',
    coverage_3: 'von 3 oder mehr',
    coverage_sensor: 'Von {sensor} gesehen',
    coverage_hint: 'Tippe auf einen Sensor, um nur zu sehen, was er sieht.',
    coverage_rooms:
      'Der Teil der gezeichneten Fläche, auf dem bisher jemand gesehen wurde. ' +
      'Auf Möbeln geht niemand, darum bleibt er unter 100 %.',
    coverage_room: '{room}: {percent} % bisher gesehen',
    coverage_room_sensor: '{sensor} {percent} %',
    coverage_no_sensor: '{room}: Kein Sensor sieht diesen Raum.',
    heat_off: 'Die Heatmap ist aus: Schalte sie beim Stockwerk unter Neu konfigurieren ein.',
    heat_empty: 'Es wurde noch nichts gesammelt.',
    heat_error: 'Die Heatmap konnte nicht geladen werden.',
    duration_s: '{n} s',
    duration_min: '{n} min',
    duration_h: '{n} h',
    duration_d: '{n} T',
    aria_longest: 'Längster Aufenthalt: {place}, {duration}.',
    aria_longest_outside: 'Längster Aufenthalt ausserhalb aller Orte: {duration}.',
    aria_walked: 'Durchgegangen, kein langer Aufenthalt.',
    aria_coverage: 'Gesehen von: {sensors}.',
  },
};

/** The texts for the user's language, English when it is not translated. */
export function textsFor(hass) {
  return TEXTS[languageOf(hass).split('-')[0]] ?? TEXTS.en;
}

/** The user's language as Home Assistant has it. */
export function languageOf(hass) {
  return String(hass?.locale?.language ?? hass?.language ?? 'en');
}

/** Fill `{name}` placeholders. */
export function format(text, values) {
  return text.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));
}
