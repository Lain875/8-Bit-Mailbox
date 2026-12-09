// Festival greetings shown on the hello screen. Lunar/qingming dates are
// precomputed per solar year (2024-2060) so detection is a simple lookup.

const LUNAR_FESTIVALS = {
  2024: { '02-09': 'spring', '02-10': 'spring', '02-24': 'lantern', '04-04': 'qingming', '06-10': 'dragon', '08-10': 'qixi', '09-17': 'midautumn', '10-11': 'double9' },
  2025: { '01-28': 'spring', '01-29': 'spring', '02-12': 'lantern', '04-04': 'qingming', '05-31': 'dragon', '08-29': 'qixi', '10-06': 'midautumn', '10-29': 'double9' },
  2026: { '02-16': 'spring', '02-17': 'spring', '03-03': 'lantern', '04-05': 'qingming', '06-19': 'dragon', '08-19': 'qixi', '09-25': 'midautumn', '10-18': 'double9' },
  2027: { '02-05': 'spring', '02-06': 'spring', '02-20': 'lantern', '04-05': 'qingming', '06-09': 'dragon', '08-08': 'qixi', '09-15': 'midautumn', '10-08': 'double9' },
  2028: { '01-25': 'spring', '01-26': 'spring', '02-09': 'lantern', '04-04': 'qingming', '05-28': 'dragon', '08-26': 'qixi', '10-03': 'midautumn', '10-26': 'double9' },
  2029: { '02-12': 'spring', '02-13': 'spring', '02-27': 'lantern', '04-04': 'qingming', '06-16': 'dragon', '08-16': 'qixi', '09-22': 'midautumn', '10-16': 'double9' },
  2030: { '02-02': 'spring', '02-03': 'spring', '02-17': 'lantern', '04-05': 'qingming', '06-05': 'dragon', '08-05': 'qixi', '09-12': 'midautumn', '10-05': 'double9' },
  2031: { '01-22': 'spring', '01-23': 'spring', '02-06': 'lantern', '04-05': 'qingming', '06-24': 'dragon', '08-24': 'qixi', '10-01': 'midautumn', '10-24': 'double9' },
  2032: { '02-10': 'spring', '02-11': 'spring', '02-25': 'lantern', '04-04': 'qingming', '06-12': 'dragon', '08-12': 'qixi', '09-19': 'midautumn', '10-12': 'double9' },
  2033: { '01-30': 'spring', '01-31': 'spring', '02-14': 'lantern', '04-04': 'qingming', '06-01': 'dragon', '08-01': 'qixi', '09-08': 'midautumn', '10-01': 'double9' },
  2034: { '02-18': 'spring', '02-19': 'spring', '03-05': 'lantern', '04-05': 'qingming', '06-20': 'dragon', '08-20': 'qixi', '09-27': 'midautumn', '10-20': 'double9' },
  2035: { '02-07': 'spring', '02-08': 'spring', '02-22': 'lantern', '04-05': 'qingming', '06-10': 'dragon', '08-10': 'qixi', '09-16': 'midautumn', '10-09': 'double9' },
  2036: { '01-27': 'spring', '01-28': 'spring', '02-11': 'lantern', '04-04': 'qingming', '05-30': 'dragon', '08-28': 'qixi', '10-04': 'midautumn', '10-27': 'double9' },
  2037: { '02-14': 'spring', '02-15': 'spring', '03-01': 'lantern', '04-04': 'qingming', '06-18': 'dragon', '08-17': 'qixi', '09-24': 'midautumn', '10-17': 'double9' },
  2038: { '02-03': 'spring', '02-04': 'spring', '02-18': 'lantern', '04-05': 'qingming', '06-07': 'dragon', '08-07': 'qixi', '09-13': 'midautumn', '10-07': 'double9' },
  2039: { '01-23': 'spring', '01-24': 'spring', '02-07': 'lantern', '04-05': 'qingming', '05-27': 'dragon', '08-26': 'qixi', '10-02': 'midautumn', '10-26': 'double9' },
  2040: { '02-11': 'spring', '02-12': 'spring', '02-26': 'lantern', '04-04': 'qingming', '06-14': 'dragon', '08-14': 'qixi', '09-20': 'midautumn', '10-14': 'double9' },
  2041: { '01-31': 'spring', '02-01': 'spring', '02-15': 'lantern', '04-04': 'qingming', '06-03': 'dragon', '08-03': 'qixi', '09-10': 'midautumn', '10-03': 'double9' },
  2042: { '01-21': 'spring', '01-22': 'spring', '02-05': 'lantern', '04-04': 'qingming', '06-22': 'dragon', '08-22': 'qixi', '09-28': 'midautumn', '10-22': 'double9' },
  2043: { '02-09': 'spring', '02-10': 'spring', '02-24': 'lantern', '04-05': 'qingming', '06-11': 'dragon', '08-11': 'qixi', '09-17': 'midautumn', '10-11': 'double9' },
  2044: { '01-29': 'spring', '01-30': 'spring', '02-13': 'lantern', '04-04': 'qingming', '05-31': 'dragon', '07-31': 'qixi', '10-05': 'midautumn', '10-29': 'double9' },
  2045: { '02-16': 'spring', '02-17': 'spring', '03-03': 'lantern', '04-04': 'qingming', '06-19': 'dragon', '08-19': 'qixi', '09-25': 'midautumn', '10-18': 'double9' },
  2046: { '02-05': 'spring', '02-06': 'spring', '02-20': 'lantern', '04-04': 'qingming', '06-08': 'dragon', '08-08': 'qixi', '09-15': 'midautumn', '10-08': 'double9' },
  2047: { '01-25': 'spring', '01-26': 'spring', '02-09': 'lantern', '04-05': 'qingming', '05-29': 'dragon', '08-27': 'qixi', '10-04': 'midautumn', '10-27': 'double9' },
  2048: { '02-13': 'spring', '02-14': 'spring', '02-28': 'lantern', '04-04': 'qingming', '06-15': 'dragon', '08-16': 'qixi', '09-22': 'midautumn', '10-16': 'double9' },
  2049: { '02-01': 'spring', '02-02': 'spring', '02-16': 'lantern', '04-04': 'qingming', '06-04': 'dragon', '08-05': 'qixi', '09-11': 'midautumn', '10-05': 'double9' },
  2050: { '01-22': 'spring', '01-23': 'spring', '02-06': 'lantern', '04-04': 'qingming', '06-23': 'dragon', '08-23': 'qixi', '09-30': 'midautumn', '10-24': 'double9' },
  2051: { '02-10': 'spring', '02-11': 'spring', '02-25': 'lantern', '04-05': 'qingming', '06-13': 'dragon', '08-12': 'qixi', '09-19': 'midautumn', '10-13': 'double9' },
  2052: { '01-31': 'spring', '02-01': 'spring', '02-15': 'lantern', '04-04': 'qingming', '06-01': 'dragon', '08-01': 'qixi', '09-07': 'midautumn', '10-30': 'double9' },
  2053: { '02-18': 'spring', '02-19': 'spring', '03-05': 'lantern', '04-04': 'qingming', '06-20': 'dragon', '08-20': 'qixi', '09-26': 'midautumn', '10-20': 'double9' },
  2054: { '02-07': 'spring', '02-08': 'spring', '02-22': 'lantern', '04-04': 'qingming', '06-10': 'dragon', '08-10': 'qixi', '09-16': 'midautumn', '10-09': 'double9' },
  2055: { '01-27': 'spring', '01-28': 'spring', '02-11': 'lantern', '04-05': 'qingming', '05-30': 'dragon', '08-29': 'qixi', '10-05': 'midautumn', '10-28': 'double9' },
  2056: { '02-14': 'spring', '02-15': 'spring', '02-29': 'lantern', '04-04': 'qingming', '06-17': 'dragon', '08-17': 'qixi', '09-24': 'midautumn', '10-17': 'double9' },
  2057: { '02-03': 'spring', '02-04': 'spring', '02-18': 'lantern', '04-04': 'qingming', '06-06': 'dragon', '08-06': 'qixi', '09-13': 'midautumn', '10-06': 'double9' },
  2058: { '01-23': 'spring', '01-24': 'spring', '02-07': 'lantern', '04-04': 'qingming', '06-25': 'dragon', '08-25': 'qixi', '10-02': 'midautumn', '10-25': 'double9' },
  2059: { '02-11': 'spring', '02-12': 'spring', '02-26': 'lantern', '04-05': 'qingming', '06-14': 'dragon', '08-14': 'qixi', '09-21': 'midautumn', '10-14': 'double9' },
  2060: { '02-01': 'spring', '02-02': 'spring', '02-16': 'lantern', '04-04': 'qingming', '06-03': 'dragon', '08-02': 'qixi', '09-09': 'midautumn', '10-02': 'double9' },
};

// Festivals on a fixed Gregorian date (month-day).
const FIXED_FESTIVALS = {
  '01-01': 'newyear',
  '02-14': 'valentine',
  '03-08': 'womens',
  '05-01': 'labour',
  '06-01': 'children',
  '09-10': 'teachers',
  '10-01': 'national',
  '10-31': 'halloween',
  '12-25': 'christmas',
};

const GREETINGS = {
  newyear: 'happy new year',
  valentine: "happy valentine's day",
  womens: "happy women's day",
  labour: 'happy labour day',
  children: "happy children's day",
  teachers: "happy teachers' day",
  national: 'happy national day',
  halloween: 'happy halloween',
  christmas: 'merry christmas',
  spring: 'happy lunar new year',
  lantern: 'happy lantern festival',
  qingming: 'qingming festival',
  dragon: 'happy dragon boat festival',
  qixi: 'happy qixi festival',
  midautumn: 'happy mid-autumn festival',
  double9: 'happy double ninth festival',
  mothers: "happy mother's day",
  thanksgiving: 'happy thanksgiving',
};

export function getFestivalGreeting(date = new Date()) {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const mmdd = `${mm}-${dd}`;

  if (FIXED_FESTIVALS[mmdd]) return GREETINGS[FIXED_FESTIVALS[mmdd]];

  const weekday = date.getDay();
  // Mother's Day: second Sunday of May.
  if (month === 5 && weekday === 0 && Math.ceil(day / 7) === 2) return GREETINGS.mothers;
  // Thanksgiving (US): fourth Thursday of November.
  if (month === 11 && weekday === 4 && Math.ceil(day / 7) === 4) return GREETINGS.thanksgiving;

  const yearTable = LUNAR_FESTIVALS[date.getFullYear()];
  if (yearTable && yearTable[mmdd]) return GREETINGS[yearTable[mmdd]];
  return null;
}
