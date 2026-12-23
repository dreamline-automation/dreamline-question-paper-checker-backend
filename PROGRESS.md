# Progress

| Phase | Status |
|---|---|
| 1. Signup and login | Built and tested, waiting for owner's OK |
| 2. Upload | Not started |
| 3. Checking | Not started |
| 4. Review and report | Not started |
| 5. Google Sheet | Not started |
| 6. Security testing | Not started |
| 7. Deployment | Not started |

## Phase 1
- Signup with secret code; admin email becomes admin; teachers wait for approval
- Login, logout, 7-day sessions; blocking a teacher logs them out at once
- Limits: 10 signup attempts an hour per connection; 5 wrong passwords in 15 minutes per email and connection
- Every other API address needs login
- 19 automatic tests, plus a full signup > approve > login > block run in a browser

## Decisions
- Uploaded files will be kept privately in MongoDB and deleted after 30 days
- Monthly checking limit: $25
- Frontend and backend will share one web address when live
- Screens and reports never name the checking service

## Not available yet
- "Forgot password"
- Student and usage screens for the admin (Phases 2 to 4)
