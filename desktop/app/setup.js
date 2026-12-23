const $ = (id) => document.getElementById(id);
const form = $('form');
let keyFile = '';

function showError(result) {
  $('error').textContent = result.message;
  $('error').hidden = false;
  if (result.sheetEmail) $('sheet-email').textContent = result.sheetEmail;
  const box = form.elements[result.field === 'GOOGLE_SHEET' ? 'SHEET_LINK' : result.field];
  if (box) box.focus();
}

window.setup.open().then((now) => {
  form.elements.ADMIN_EMAIL.value = now.ADMIN_EMAIL;
  form.elements.MONTHLY_LIMIT_USD.value = now.MONTHLY_LIMIT_USD;
  form.elements.MONGODB_URI.required = now.isNew;
  if (now.isNew) return;
  $('title').textContent = 'Settings';
  $('cancel').hidden = false;
  $('code-hint').textContent = 'At least 12 characters. Leave it empty to keep the code you have.';
  for (const name of ['MONGODB_URI', 'ANTHROPIC_API_KEY', 'SIGNUP_SECRET']) if (now.saved[name]) form.elements[name].placeholder = 'Saved. Leave empty to keep it.';
  if (now.saved.GOOGLE_SHEET) form.elements.SHEET_LINK.placeholder = 'Saved. Leave empty to keep it.';
  if (now.sheetEmail) $('sheet-email').textContent = now.sheetEmail;
});

$('file').addEventListener('change', async () => {
  const [file] = $('file').files;
  keyFile = file && file.size < 20_000 ? await file.text() : '';
  let email = '';
  try {
    email = JSON.parse(keyFile).client_email;
  } catch { /* the save button explains a wrong file */ }
  $('sheet-email').textContent = email || 'this is not a Google key file';
});
$('cancel').addEventListener('click', () => window.setup.close());

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  $('error').hidden = true;
  $('save').disabled = true;
  $('save').textContent = 'Testing…';
  const result = await window.setup.save({ ...Object.fromEntries(new FormData(form)), KEY_FILE: keyFile });
  $('save').disabled = false;
  $('save').textContent = 'Test and save';
  if (result && !result.ok) showError(result);
});
