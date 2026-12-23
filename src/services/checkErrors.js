// A checking problem, kept as a short code so each person sees a message meant for them.
export class CheckError extends Error {
  constructor(code, detail) {
    super(detail ?? code);
    this.code = code;
  }
}

const FOR_ADMIN = {
  NO_KEY: 'The checking key is missing. Add it to the .env file of the backend and start the backend again.',
  BAD_KEY: 'The checking key is wrong or was removed. Put a correct key in the .env file and start the backend again.',
  NO_CREDIT: 'There is no credit left for checking. Add credit to the checking account, then press Try Again.',
  LIMIT: 'The monthly limit has been reached. Increase MONTHLY_LIMIT_USD in the .env file and start the backend again, or wait for next month.',
  SETUP: 'The checking service refused the request. The exact reason is in the backend window.',
};
const FOR_ALL = {
  BUSY: 'The checking service is busy. Press Try Again. It will continue from where it stopped.',
  BAD_OUTPUT: 'This could not be completed. Press Try Again. It will continue from where it stopped.',
  FILES_GONE: 'The uploaded pages are no longer available. Please upload them again.',
};

export const errorMessage = (code, user) =>
  FOR_ALL[code] ??
  (user.role === 'admin' ? FOR_ADMIN[code] ?? FOR_ALL.BUSY : 'Checking is not available right now. Please tell the admin.');
