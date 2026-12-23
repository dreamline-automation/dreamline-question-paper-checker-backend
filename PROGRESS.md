# Progress

| Phase | Status |
|---|---|
| 1. Signup and login | Done |
| 2. Upload | Done |
| 3. Checking | Built and tested with a pretend service; first real check still to do |
| 4. Review and report | Done |
| 5. Google Sheet | Built and tested with a stand-in, waiting for owner's sheet |
| 6. Security testing | Not started |
| 7. Deployment | Not started |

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
- The paper is read and solved without the key, then compared with the key; differences are shown to the teacher
- Teacher corrects and confirms questions, answers, marks and choices before checking can start
- Pages are grouped by student as a suggestion; warnings for unclear, cut and turned pages
- Step marks, other correct methods, repeated answers, crossed-out work, choices and extra attempts
- All marks, limits, totals and percentages are calculated in `src/services/score.js`, never by the checking service
- Saved after every 8 questions; Try Again continues from there; finished work is never paid for twice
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
