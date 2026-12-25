# Progress

| Phase | Status |
|---|---|
| 1. Signup and login | Done |
| 2. Upload | Done |
| 3. Checking | Built and tested with a pretend service; first real check still to do |
| 4. Review and report | Done |
| 5. Google Sheet | Built; first run with the owner's real sheet not confirmed yet |
| 6. Security testing | Done |
| 7. Deployment | Ready, not online (owner's decision). Steps are in GOING-LIVE.md |

## Phase 1
- Signup with secret code; admin email becomes admin; teachers wait for approval
- Login, logout, 7-day sessions; blocking a teacher logs them out at once
- Limits: 10 signup attempts an hour per connection; 5 wrong passwords in 15 minutes per email and connection
- Every other API address needs login
- 19 automatic tests, plus a full signup > approve > login > block run in a browser

## Phase 2
- New test: class, subject, test number; the same test cannot be made twice
- Upload PDF, JPG, PNG or WEBP, up to 50 MB a file; 40 paper pages, 60 key pages, 400 answer pages a test
- The original is saved first, then pages are prepared in the background and continue after a restart
- Preview, reorder, rotate, delete; warnings for blurred, dark, blank and small pages
- Teacher marks where each student starts and confirms the grouping
- Files are private to the teacher and admin, and deleted after `FILE_DAYS` days
- Tests cover damaged, wrong-type, oversized and interrupted uploads

## Phase 3
- The paper and key are read together in one request. The key is trusted: the paper is not solved and mistakes in the key
  are not looked for (owner's decision, to save cost). A question that is missing in the key is never solved: checking waits until the admin enters its answer
- Teacher corrects and confirms questions, answers, marks and choices before checking can start
- Staff mark where each student starts and choose the name from the list, with the first page shown beside it. The paid
  step that sorted pages and read names was removed (owner's decision, saves about $0.05 for 8 pages)
- Step marks, other correct methods, repeated answers, crossed-out work, choices and extra attempts
- All marks, limits, totals and percentages are calculated in `src/services/score.js`, never by the checking service
- Saved after every 8 questions; Try Again continues from there; finished work is never paid for twice
- A group of questions without a usable answer is split and tried again on the cheaper model. The expensive model gets
  only the questions that still fail, together at the end
- Students of one test share the stored question paper, also when they are checked at the same time
- Busy: retries with longer waits, then the next model. Wrong key or no credit: stops at once and tells the admin
- Monthly limit and the cost of each check are on the admin's "Cost and problems" screen

## Phase 4
- Teacher confirms student details, chooses between repeated answers or extra choice questions, and changes marks, mistake, method and feedback
- The first checking is kept unchanged; the teacher's changes are saved next to it
- Approval needs confirmed details and no question left to review; any later change removes the approval
- One result per student per test (same teacher, class, subject, test number, name and roll number), even when the test is made again
- PDF report made on demand by `src/services/report.js`, with Hindi and maths symbols; it is never stored on a public link
- Past results: search by name, class, subject and test number. Results stay after the uploaded pages are deleted

## Phase 5
- Approved results are saved in MongoDB first, then sent to the "Paper Checker" tab of the Google Sheet
- Rows are found by "Result ID", so approving again updates the old row; a deleted and remade result uses its old row
- If Google fails, results wait and are sent again after 1, 2, 4 ... up to 60 minutes; the admin can press Try Again
- Text is written as plain text, so nothing typed by a student can run as a formula
- Results approved before the sheet was connected are added as soon as it is connected
- Tested with a stand-in for Google; the first run with the owner's real sheet is still to do

## Phase 6
Problems found by attacking the app, all fixed and covered by `tests/security.test.js`:
1. One attacker could use up the login limit and lock the owner out
2. Changing the IPv6 address gave more guesses of the signup code
3. A stolen password could not be changed; now there is Change password, Forgot password (admin) and `npm run reset-password`
4. Student names typed in search were written in the server log
5. Pieces of a student file stayed in the database if the server stopped during an upload
6. Uploads could fill the database, which would also stop saving marks
7. A very long report could freeze the server for about 8 seconds
8. Broken addresses and hidden characters gave a server error
9. A PDF could contain a giant picture; now there is a limit
10. On a computer at home, others on the same Wi-Fi could reach the backend
Already safe: access to other teachers' data, requests from other websites, database commands in place of text, web code
in student papers, harmful files, changed cookies, secrets in the code history, known weak packages (0 found).
To check on the live server: HTTPS, and the visitor address behind the hosting service (GOING-LIVE.md, Step 4).

## Phase 7
- The backend also serves the finished website from `web`, so one server and one address are enough
- Strict browser safety rules (only the app's own files can load); whole flow tested in a browser this way
- Memory measured: up to 0.8 GB with a 46 MB scanned PDF, so the server needs at least 1 GB
- Not done: nothing was bought or put online, and no hosting service was tested

## Web app only (owner's decision)
- The Windows program (.exe) was removed. The app is used in the browser, on a phone or a computer
- `Start Paper Checker.bat` still starts the web app on a Windows computer; GitHub tests it after every push (`tests.yml`)

## Taking photos on a phone
- "Take photo" opens the phone camera for the question paper, answer key and answer sheets; each photo uploads by itself
- For answer sheets: "same student" or "next student", so pages are grouped already
- If the connection is lost, the photos wait in order and "Try again" continues
- Tested with an imitated phone, not yet with a real one. A phone can open the app only after it is online (GOING-LIVE.md)

## Automatic marking (owner's decision)
- The person using the app is not a teacher, so all marks are decided by the checking. Questions missing in the key, missing
  marks, unclear writing and repeated answers are shown as notes and never stop the work
- Writing that cannot be read gets no marks; the app suggests a clearer photo
- Staff confirm only the pages of each student and the student's details. Only the admin can change answers and marks
- This replaces the earlier rules "teacher confirms the key", "Needs teacher review" and "teacher chooses the attempt"

## Phone use for people who are not used to computers
- The website can be added to the phone's home screen (needs the https address of the live website)
- Reading the paper, using its answers and checking the students start by themselves
- Staff do not see the answers screen; the admin still does
- Login lasts 30 days instead of 7. The admin can block an account at once if a phone is lost

## Dreamline Tracker
- Approved results go into the **Tests** tab of the Dreamline Tracker; Test Register and Tests (Date-wise) fill themselves
- The student is chosen from the tracker's own list (`GET /api/students`)
- Checked with one real result

## Cost
- First real test (53 questions, 1 student, 8 answer pages): $1.18, of which about $0.50 was one group of questions that
  failed twice and was then done by the expensive model. Changed as described in Phase 3; not yet measured on a real paper

- Owner's decision: lowest cost comes first. The cheapest model does everything: it reads the paper and key and marks the
  answers (`MODELS`). The next model is used only when the cheapest one fails. About $0.03 for each student like this one
- Reading a paper and key with the cheapest model was not tried on a real paper yet. A mistake there affects every student
- Trial of the cheapest model on the same paper: same total (15 of 80) and the same marks for 8 of 13 counted answers;
  none of the 4 long answers had exactly the same marks, and it missed one crossed-out attempt

## To confirm with real papers
- Quality of checking on real handwriting, in English and Hindi, and the real cost per student
- Blur limits (set with computer-made sample pages)

## Rules used (the teacher can change these for each student while reviewing)
- Same question answered twice: the first answer that is not crossed out counts
- Too many choice questions answered: the ones written first count

## Decisions
- Uploaded files will be kept privately in MongoDB and deleted after 30 days
- Monthly checking limit: $25
- Frontend and backend will share one web address when live
- Screens and reports never name the checking service

## Not available yet
- "Forgot password"
- Student and usage screens for the admin (Phases 2 to 4)
