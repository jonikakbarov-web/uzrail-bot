// Коды станций eticket.railway.uz (7 цифр).
// Любой другой код можно прислать боту вручную.
export const STATIONS = [
  { code: '2900000', name: 'Ташкент' },
  { code: '2900001', name: 'Ташкент-Северный' },
  { code: '2900002', name: 'Ташкент-Южный' },
  { code: '2900700', name: 'Самарканд' },
  { code: '2900800', name: 'Бухара' },
  { code: '2900930', name: 'Навои' },
  { code: '2900750', name: 'Карши' },
  { code: '2900720', name: 'Джизак' },
  { code: '2900850', name: 'Гулистан' },
  { code: '2900255', name: 'Термез' },
  { code: '2900790', name: 'Ургенч' },
  { code: '2900172', name: 'Хива' },
  { code: '2900680', name: 'Андижан' },
  { code: '2900940', name: 'Наманган' },
  { code: '2900880', name: 'Коканд' },
];

export const stationName = (code) =>
  STATIONS.find((s) => s.code === code)?.name || `станция ${code}`;
