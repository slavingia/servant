'use strict';
const api = window.servantSetup;
const $ = id => document.getElementById(id);
const answers = { team: '', name: '', key: '', reach: 'anywhere' };
const STEPS = [
  ['agent', 'Install Agent'], ['server', 'Start the server'], ['check', 'Check Agent answers'],
  ['address', 'Get an address'], ['signin', 'Sign you in'],
];
let failed = null;
let ownerLink = null;

function show(name) {
  document.querySelectorAll('section[data-screen]').forEach(s => { s.hidden = s.dataset.screen !== name; });
  const first = document.querySelector(`section[data-screen="${name}"] input:not([type=radio])`);
  if (first) setTimeout(() => first.focus(), 0);
}

function renderSteps() {
  $('steps').replaceChildren(...STEPS.map(([id, label]) => {
    const li = document.createElement('li');
    li.id = 'step-' + id;
    li.textContent = label;
    return li;
  }));
}

function setStep(id, status, note) {
  const li = $('step-' + id);
  if (!li) return;
  li.className = status;
  li.querySelector('small')?.remove();
  if (note) { const small = document.createElement('small'); small.textContent = note; li.append(small); }
}

async function install() {
  failed = null;
  $('progress-error').textContent = '';
  $('progress-actions').hidden = true;
  $('progress-title').textContent = `Setting up ${answers.team}`;
  show('progress');
  const result = await api.start({ ...answers });
  if (result.ownerLink) {
    ownerLink = result.ownerLink;
    await showInvite();
  }
}

api.onProgress(({ step, status, message, result }) => {
  const note = status === 'done' && result === 'skipped' ? 'Later' : status === 'done' && result === 'local' ? 'This Mac only' : '';
  setStep(step, status, note);
  if (status === 'failed') {
    failed = step;
    $('progress-error').textContent = message;
    $('progress-actions').hidden = false;
    const skip = $('skip');
    skip.hidden = !['check', 'address'].includes(step);
    skip.textContent = step === 'check' ? 'Continue without Agent' : 'Continue on this Mac only';
  }
});
api.onLog(text => { const log = $('log'); log.textContent = (log.textContent + text).slice(-20000); log.scrollTop = log.scrollHeight; });

async function showInvite() {
  show('invite');
  const state = await api.state();
  $('open-team').textContent = `Open ${state.team}`;
  try {
    const invite = await api.invite();
    $('team-link').textContent = invite.web || invite.link;
    $('team-link').dataset.share = invite.share;
    if (invite.local) $('invite-note').textContent = 'This link works only on this Mac for now. Give the server an address to invite people on other devices.';
  } catch (error) { $('team-link').textContent = `Couldn't make a link: ${error.message}`; }
  pollPeople();
}

let known = null;
async function pollPeople() {
  try {
    const people = await api.people();
    const list = $('joined');
    const others = people.filter(p => p.role !== 'owner' || known);
    if (known === null) known = new Set(people.map(p => p.id));
    if (others.length) {
      list.replaceChildren(...people.map(p => {
        const li = document.createElement('li');
        if (!known.has(p.id)) li.className = 'new';
        const span = document.createElement('span');
        span.textContent = known.has(p.id) ? p.name : `${p.name} joined`;
        li.append(span);
        return li;
      }));
    }
  } catch { /* the server is restarting; the next poll catches up */ }
  setTimeout(pollPeople, 4000);
}

function linkRow(name, invite) {
  const li = document.createElement('li');
  const span = document.createElement('span');
  span.textContent = name;
  const copy = document.createElement('button');
  copy.className = 'secondary'; copy.textContent = 'Copy';
  copy.onclick = async () => { await api.copy(invite.web || invite.link); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1500); };
  const share = document.createElement('button');
  share.className = 'secondary'; share.textContent = 'Share…';
  share.onclick = () => api.share(invite.share);
  li.append(span, copy, share);
  return li;
}

const actions = {
  join: () => api.join(),
  console: () => api.console(),
  async 'team-next'() {
    answers.team = $('team').value; answers.name = $('name').value;
    const checked = await api.checkAnswers({ ...answers, key: '' });
    $('team-error').textContent = checked.error || '';
    if (checked.error) return;
    Object.assign(answers, { team: checked.team, name: checked.name });
    show('claude');
  },
  async 'key-next'(button) {
    const key = $('key').value.trim();
    const shape = await api.checkAnswers({ ...answers, key });
    if (!key || shape.error) { $('key-error').textContent = key ? shape.error : 'Paste a key, or choose Set up Agent later'; return; }
    button.disabled = true; button.textContent = 'Checking…';
    const result = await api.checkKey(key).catch(error => ({ ok: false, error: `Couldn't reach Anthropic: ${error.message}` }));
    button.disabled = false; button.textContent = 'Check key and continue';
    $('key-error').textContent = result.ok ? '' : result.error;
    if (!result.ok) return;
    answers.key = key;
    show('reach');
  },
  'key-later'() { answers.key = ''; $('key').value = ''; show('reach'); },
  install() { answers.reach = document.querySelector('input[name=reach]:checked').value; renderSteps(); install(); },
  retry() { install(); },
  async skip() { if (failed) { await api.skip(failed); install(); } },
  details() { $('log').hidden = !$('log').hidden; },
  async 'copy-team'(button) { await api.copy($('team-link').textContent); button.textContent = 'Copied'; setTimeout(() => { button.textContent = 'Copy link'; }, 1500); },
  'share-team'() { api.share($('team-link').dataset.share); },
  async person(button) {
    const name = $('person').value.trim();
    if (!name) { $('person').focus(); return; }
    button.disabled = true;
    try { const invite = await api.invite(name); $('people-links').prepend(linkRow(name, invite)); $('person').value = ''; }
    catch (error) { $('people-links').prepend(Object.assign(document.createElement('li'), { textContent: `Couldn't make a link for ${name}: ${error.message}` })); }
    button.disabled = false;
  },
  open: () => api.open(),
};

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.go) show(button.dataset.go);
  else if (actions[button.dataset.action]) actions[button.dataset.action](button);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Enter') return;
  const screen = document.querySelector('section[data-screen]:not([hidden])');
  if (event.target.id === 'person') { screen.querySelector('[data-action=person]').click(); return; }
  screen?.querySelector('button.primary')?.click();
});

(async () => {
  const state = await api.state();
  if (state.answers) { $('team').value = state.answers.team || ''; $('name').value = state.answers.name || ''; }
  if (location.hash === '#invite') await showInvite();
})();
