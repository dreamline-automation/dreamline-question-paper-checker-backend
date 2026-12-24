// Puts results into the "Tests" tab of the Dreamline Tracker. Its other tabs are calculated from that tab.
export const TESTS = 'Tests';
export const TRACKER_ID = 'Paper Checker ID';
export const TEST_TYPE = 'Unit Test';
const HEAD = {
  date: 'तारीख (DD/MM/YYYY)', type: 'Test Type', student: 'बच्चा चुनें', subject: 'Subject', chapter: 'Chapter / Topic',
  teacher: 'Teacher', marks: 'Marks मिले', total: 'Total Marks',
};
const ALIASES = { math: 'maths', mathematics: 'maths', sst: 'social studies', 'social science': 'social studies', bio: 'biology', computers: 'computer' };

const plain = (v) => String(v ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const classOf = (v) => /\d+/.exec(String(v ?? ''))?.[0] ?? plain(v);
const isTracker = (titles) => [TESTS, 'Students'].every((t) => titles.includes(t));
const values = (rows) => rows.slice(1).map((r) => r.map((c) => String(c).trim()));

// Google Sheets saves a date as the number of days since 30 December 1899.
const indianDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const days = (utc) => Math.round((utc - Date.UTC(1899, 11, 30)) / 86_400_000);
const serial = (date) => days(Date.parse(indianDay.format(date)));
const typedDate = (text) => {
  const [, d, m, y] = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text ?? '') ?? [];
  return y ? days(Date.UTC(y, m - 1, d)) : text ?? '';
};

const toStudents = (rows) => values(rows).filter(([id, name]) => /^S\d+$/.test(id) && name).map(([id, name, className = '']) => ({ id, name, className }));

// Only ID, name and class are read. Phone numbers stay in the sheet.
export async function readStudents({ google, read }) {
  const { sheets } = await google('GET', '?fields=sheets.properties(title,sheetId)');
  return isTracker(sheets.map((s) => s.properties.title)) ? toStudents(await read('Students', 'A1:C')) : [];
}

// The student chosen from the list, or the only one with this name in this class. Never a guess between two.
export function findStudent(students, { name, rollNo, className }) {
  const chosen = students.find((s) => s.id === rollNo);
  if (chosen) return chosen;
  const same = students.filter((s) => plain(s.name) === plain(name) && classOf(s.className) === classOf(className));
  return same.length === 1 ? same[0] : null;
}

// Returns what happened to each result: { [result id]: message }. Empty when this sheet is not the tracker.
// "replaced" says which old result a new one takes the place of.
export async function saveToTracker({ google, read, fail }, results, replaced) {
  const { sheets } = await google('GET', '?fields=sheets.properties(title,sheetId,gridProperties.columnCount)');
  const props = new Map(sheets.map((s) => [s.properties.title, s.properties]));
  if (!isTracker([...props.keys()])) return {};
  const optional = (tab, range) => (props.has(tab) ? read(tab, range) : []);
  const [studentRows, lists, batches] = await Promise.all([read('Students', 'A1:C'), optional('Lists', 'A1:C'), optional('Batches', 'A1:C')]);
  const students = toStudents(studentRows);
  const listOf = (name) => values(lists).map((r) => r[lists[0]?.indexOf(name)]).filter(Boolean);
  const [subjects, teachers] = [listOf('Subject'), listOf('Teacher')];

  const subjectOf = (text) => {
    const wanted = ALIASES[plain(text)] ?? plain(text);
    return subjects.find((s) => plain(s) === wanted) ?? (subjects.includes('Other') ? 'Other' : text);
  };
  const known = (name) => teachers.find((t) => plain(t) === plain(name));
  // The student's own teacher, or else the one most students of the class have in this subject.
  const teacherOf = (student, subject, owner) => {
    const classmates = new Set(students.filter((s) => classOf(s.className) === classOf(student.className)).map((s) => s.id));
    const inSubject = values(batches).filter(([id, s, t]) => classmates.has(id) && plain(s) === plain(subject) && known(t));
    const count = (t) => inSubject.filter((b) => b[2] === t).length;
    const usual = inSubject.map((b) => b[2]).sort((a, b) => count(b) - count(a))[0];
    const short = (t) => plain(t).replace(/ (sir|ma'?am|madam)$/, '');
    return known(inSubject.find(([id]) => id === student.id)?.[2] ?? usual) ?? teachers.find((t) => short(t) === short(owner)) ?? '';
  };

  // Read last, so the rows are as new as possible.
  const grid = await read(TESTS, 'A1:ZZ');
  const heads = grid[0] ?? [];
  const at = Object.fromEntries(Object.entries(HEAD).map(([k, h]) => [k, heads.indexOf(h)]));
  if (Object.values(at).includes(-1)) throw fail('TESTS_HEADING');
  const { sheetId, gridProperties } = props.get(TESTS);
  const requests = [];
  const cell = (row, column, value) => requests.push({
    updateCells: {
      range: { sheetId, startRowIndex: row, endRowIndex: row + 1, startColumnIndex: column, endColumnIndex: column + 1 },
      rows: [{ values: [{ userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value } }] }],
      fields: 'userEnteredValue',
    },
  });
  let idColumn = heads.indexOf(TRACKER_ID);
  if (idColumn < 0) {
    idColumn = Math.max(...grid.map((r) => r.length));
    if (idColumn >= gridProperties.columnCount) requests.push({ appendDimension: { sheetId, dimension: 'COLUMNS', length: 1 } });
    cell(0, idColumn, TRACKER_ID);
  }

  const rowOf = new Map(grid.map((r, i) => [r[idColumn], i]).filter(([id, i]) => id && i > 0));
  // Formulas fill some columns down to the end, so only the typed columns say where the data ends.
  let end = grid.findLastIndex((r) => Object.values(at).some((c) => r[c]) || r[idColumn]) + 1;
  const done = {};
  // The Test Register shows one line for each date, class, subject, chapter and teacher.
  // So all students of one test get the same ones, also when the owner has corrected them in the sheet.
  const shared = new Map();
  const sharedOf = (test, siblings) => {
    const other = siblings.map((id) => grid[rowOf.get(id)]).find(Boolean);
    if (!shared.has(test) && other) {
      shared.set(test, { date: typedDate(other[at.date]), type: other[at.type], chapter: other[at.chapter], teacher: other[at.teacher] });
    }
    return shared.get(test);
  };
  for (const { result, owner, siblings } of results) {
    const student = findStudent(students, result);
    if (!student) {
      done[result.id] = 'Not in Tests: choose the student in the app';
      continue;
    }
    const subject = subjectOf(result.subject);
    const row = {
      student: `${student.name} | Cl ${student.className} | ${student.id}`,
      subject,
      marks: result.total,
      total: result.maximum,
    };
    let number = rowOf.get(result.id) ?? rowOf.get(replaced.get(result.id));
    if (number === undefined) {
      number = end++;
      // A new row is inserted, so a row typed by someone at this moment is moved down, not overwritten.
      requests.push({ insertDimension: { range: { sheetId, dimension: 'ROWS', startIndex: number, endIndex: number + 1 }, inheritFromBefore: number > 1 } });
      const test = String(result.test);
      if (!sharedOf(test, siblings)) {
        shared.set(test, {
          date: serial(result.test.getTimestamp()), // the day the test was made in the app
          type: TEST_TYPE,
          chapter: /^\d+$/.test(result.testNumber) ? `Test ${result.testNumber}` : result.testNumber,
          teacher: teacherOf(student, subject, owner),
        });
      }
      Object.assign(row, shared.get(test));
    }
    // Later changes leave the date, test type, chapter and teacher alone, because the owner may have corrected them.
    for (const [name, value] of Object.entries(row)) if (value !== '' && value !== undefined) cell(number, at[name], value);
    cell(number, idColumn, result.id);
    done[result.id] = 'Added to Tests';
  }
  if (Object.values(done).includes('Added to Tests')) await google('POST', ':batchUpdate', { requests });
  return done;
}
