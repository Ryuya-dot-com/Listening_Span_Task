'use strict';

const $ = selector => document.querySelector(selector);
const stage = $('#stage');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const icon = id => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const button = (id, text) => `<button class="primary" id="${id}">${text} ${icon('arrow')}</button>`;
const newId = () => {
  $('#pid').value = 'P-' + crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8,'0').toUpperCase();
};

let t, context, checked = false, busy = false;
let person, deadline, active, file, log = [];
const buffers = new Map();

function language(lang) {
  document.documentElement.lang = lang;
  t = translations[lang];
  for (const el of document.querySelectorAll('[data-text]')) el.textContent = t[el.dataset.text];
  for (const el of document.querySelectorAll('#language button')) el.setAttribute('aria-pressed', el.lang === lang);
  $('#generate').title = t.generate;
  $('#generate').setAttribute('aria-label', t.generate);
  $('#pid').title = t.rule;
  soundStatus(checked ? t.ready : t.soundHelp);
}

function soundStatus(message) {
  $('#check').disabled = busy;
  $('#check span').textContent = busy ? t.playing : checked ? t.replay : t.check;
  $('#checkStatus').textContent = message;
  $('#btnContinue').disabled = busy || !checked;
  $('#requirement').hidden = checked;
  for (const el of document.querySelectorAll('#language button')) el.disabled = busy;
}

function screen(label, html) {
  $('#phase').textContent = label;
  stage.innerHTML = html;
  stage.focus({preventScroll:true});
  window.scrollTo(0,0);
}

async function prepareAudio() {
  if (!context || context.state === 'closed') context = new AudioContext();
  await context.resume();
  const ids = ['check', ...Object.values(bank).flat().map(item => item.id)];
  // Fully decode before the first trial. No files are fetched during a session.
  for (let i = 0; i < ids.length; i += 8) {
    await Promise.all(ids.slice(i,i+8).map(async id => {
      if (buffers.has(id)) return;
      const bytes = Uint8Array.from(atob(clips[id]), c => c.charCodeAt(0));
      const buffer = await context.decodeAudioData(bytes.buffer);
      if (!buffer.length) throw new Error('Empty audio');
      buffers.set(id, buffer);
    }));
  }
}

function play(id) {
  return new Promise((resolve, reject) => {
    if (context.state !== 'running' || document.hidden) return reject();
    const source = context.createBufferSource();
    source.buffer = buffers.get(id);
    source.connect(context.destination);
    const watchdog = setTimeout(fail, source.buffer.duration * 1000 + 2500);
    function cleanup() {
      clearTimeout(watchdog);
      context.removeEventListener('statechange', stateChanged);
      document.removeEventListener('visibilitychange', fail);
      source.onended = null;
      source.disconnect();
    }
    function fail() {
      cleanup();
      reject(new Error('Playback interrupted'));
      source.stop();
    }
    function stateChanged() {
      if (context.state !== 'running') fail();
    }
    document.addEventListener('visibilitychange', fail);
    context.addEventListener('statechange', stateChanged);
    const onset = performance.now();
    source.onended = () => {
      const end = performance.now();
      cleanup();
      resolve({onset,end});
    };
    try {
      source.start();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

$('#check').onclick = async () => {
  busy = true;
  checked = false;
  soundStatus(t.loading);
  try {
    await prepareAudio();
    soundStatus(t.soundHelp);
    $('.phones').classList.add('playing');
    await play('check');
    checked = true;
  } catch {
    checked = false;
  } finally {
    busy = false;
    $('.phones').classList.remove('playing');
    soundStatus(checked ? t.ready : t.failed);
  }
};

function back() {
  if (log.length && !confirm(t.leave)) return;
  if (log.length) {
    newId();
    $('#pname').value = '';
    checked = false;
  }
  log = [];
  person = file = deadline = null;
  stage.replaceChildren();
  stage.hidden = $('#phase').hidden = true;
  $('#home').hidden = $('#language').hidden = false;
  soundStatus(checked ? t.ready : t.soundHelp);
  window.scrollTo(0,0);
}

$('#setup').onsubmit = event => {
  event.preventDefault();
  if (!checked || busy) return;
  person = {pid:$('#pid').value, participant_name:$('#pname').value.trim(),
    language:document.documentElement.lang, restarts:0};
  $('#home').hidden = $('#language').hidden = true;
  stage.hidden = $('#phase').hidden = false;
  instructions('judgment');
};

function choices(disabled = true) {
  return `<div class="choices">
    <button id="btnFalse" ${disabled ? 'disabled' : ''}><kbd>F</kbd><span>${t.false}</span></button>
    <button id="btnTrue" ${disabled ? 'disabled' : ''}><kbd>J</kbd><span>${t.true}</span></button>
  </div>`;
}

function instructions(name) {
  const intro = name === 'judgment';
  const main = name === 'main';
  const id = intro ? 'btnPractice' : main ? 'btnStart' : 'btnPracticePhase2';
  const title = intro ? t.before : main ? t.practiceEnd : t.combinedTitle;
  const start = intro ? t.begin : main ? t.start : t.begin2;
  screen(t[name], `<div class="panel instructions">
    <h2>${title}</h2>
    ${main ? `<p class="limit">${t.deadline}　<b>${deadline.deadline_ms} ms</b></p>` : ''}
    <p>${intro ? t.first : main ? t.mainText : t.remember}</p>
    ${choices()}
    <p>${intro ? t.practice : main ? t.timeoutInfo : t.howRecall}</p>
    <small>${intro ? t.detail : main ? '' : t.practice2}</small>
    <div class="actions">${button(id,start)}
      ${intro ? `<button id="cancel">${t.back}</button>` : ''}
      ${main ? `<button id="redo">${t.redo}</button>` : ''}
    </div></div>`);
  if (intro) $('#cancel').onclick = back;
  if (main) $('#redo').onclick = () => {
    if (!confirm(t.confirmRedo)) return;
    log = [];
    deadline = null;
    person.restarts++;
    instructions('judgment');
  };
  $('#'+id).onclick = () => run(name);
}

function actionKey(event) {
  return !event.repeat && !event.isComposing && !event.metaKey && !event.altKey && !event.ctrlKey;
}

function decision(item, playback, main) {
  const left = $('#btnFalse'), right = $('#btnTrue');
  $('#cue').textContent = t.decide;
  left.disabled = right.disabled = false;
  return new Promise(resolve => {
    const limit = main ? deadline.deadline_ms : 999999;
    const timer = setTimeout(() => finish(''), limit);
    function keydown(event) {
      const key = event.key.toUpperCase();
      if (actionKey(event) && (key === 'F' || key === 'J')) {
        event.preventDefault();
        finish(key);
      }
    }
    function finish(choice) {
      const now = performance.now();
      clearTimeout(timer);
      window.removeEventListener('keydown', keydown);
      left.disabled = right.disabled = true;
      left.onclick = right.onclick = null;
      if (now - playback.end >= limit) choice = '';
      const correct = choice === (item.is_plausible ? 'J' : 'F');
      resolve({choice, response:Number(correct), speed_error:Number(!choice),
        rt_ms:Math.round(now - playback.end), onset_to_response_ms:Math.round(now - playback.onset)});
    }
    left.onclick = () => finish('F');
    right.onclick = () => finish('J');
    window.addEventListener('keydown', keydown);
  });
}

function retry() {
  screen(t.interrupted, `<div class="panel"><h2>${t.interrupted}</h2><p>${t.retryText}</p>
    <div class="actions">${button('retry',t.retry)}</div></div>`);
  return new Promise(resolve => {
    $('#retry').onclick = async () => {
      $('#retry').disabled = true;
      try {
        await prepareAudio();
        resolve();
      } catch {
        $('#retry').disabled = false;
        $('#stage p').textContent = t.failed;
      }
    };
  });
}

function taskScreen(name, progress, limit) {
  screen(t[name], `<div class="panel task">
    <div class="meta"><span>${progress}</span><span>${limit}</span></div>
    <div class="stimulus">
      <div id="cue"></div><div id="letterFlash"></div><div id="feedback"></div>
    </div>${choices()}</div>`);
}

async function trial(name, item, set, total, pos, size) {
  const main = name === 'main';
  const row = active = {phase:main ? 'main' : 'practice', stage:name,
    set_index:main ? set : '', set_size:main ? size : '', trial_in_set:main ? pos : '',
    item_id:item.id, sentence:item.sentence, target:item.letter, is_plausible:item.is_plausible,
    audio_ms:Math.round(buffers.get(item.id).duration*1000), audio_retries:0, early_presses:0, interrupted:0};
  function early(event) {
    if (actionKey(event) && /^[fj]$/i.test(event.key)) row.early_presses++;
  }
  let playback;
  while (!playback) {
    taskScreen(name, t.progress(set,total,pos,size), main ? deadline.deadline_ms+' ms' : t.unlimited);
    $('#letterFlash').textContent = '+';
    await sleep(set === 1 && pos === 1 ? timing.first : timing.fixation);
    $('#letterFlash').textContent = '';
    $('#cue').innerHTML = icon('sound') + t.listen;
    window.addEventListener('keydown', early);
    try {
      playback = await play(item.id);
    } catch {
      row.audio_retries++;
      row.interrupted = 1;
    } finally {
      window.removeEventListener('keydown', early);
    }
    if (!playback) await retry();
  }
  Object.assign(row, await decision(item, playback, main));
  log.push(row);
  $('#cue').textContent = '';
  if (!main) {
    $('#feedback').textContent = row.speed_error ? t.timeout : row.response ? t.correct : t.incorrect;
    $('#feedback').className = row.response ? 'hit' : 'miss';
  }
  if (item.letter) {
    $('#letterFlash').textContent = item.letter;
    await sleep(timing.letter);
    $('#letterFlash').textContent = '';
  }
  if (!main) await sleep(timing.feedback);
  active = null;
}

async function recall(name, items, set) {
  const main = name === 'main';
  const row = active = {phase:main ? 'recall' : 'practice_recall', stage:name,
    set_index:main ? set : '', set_size:items.length, speed_error:0, interrupted:0};
  screen(t[name], `<div class="panel" id="recall"><h2>${t.recall}</h2><p>${t.recallHint}</p>
    <div id="inputs">${items.map((_,i) => `<label>${i+1}
      <input lang="en" autocomplete="off" spellcheck="false" autocorrect="off" autocapitalize="characters" aria-label="${t.position(i+1)}">
      </label>`).join('')}</div>
    <button class="primary" id="submit">${t.submit}</button></div>`);
  const fields = [...document.querySelectorAll('#inputs input')];
  fields.forEach(field => {
    field.onfocus = field.onclick = () => field.select();
    field.oninput = event => {
      if (event.isComposing) return;
      field.value = (event.data ?? field.value).normalize('NFKC').toUpperCase().replace(/[^A-Z]/g, '').slice(0,1);
    };
    field.oncompositionend = event => field.oninput(event);
  });
  fields[0].focus();
  await new Promise(resolve => {
    function submit() {
      window.removeEventListener('keydown', space, true);
      resolve();
    }
    function space(event) {
      if (actionKey(event) && event.key === ' ') {
        event.preventDefault();
        submit();
      }
    }
    $('#submit').onclick = submit;
    window.addEventListener('keydown', space, true);
  });
  const answers = fields.map(field => field.value);
  log.push({...row, ...scoreRecall(items.map(item => item.letter), answers)});
  active = null;
  taskScreen(name, '—', '—');
  $('.task').classList.add('gap');
  $('#letterFlash').textContent = '+';
  await sleep(timing.afterRecall);
}

async function run(name) {
  const blocks = plan(name, bank);
  for (const [i, items] of blocks.entries()) {
    for (const [j, item] of items.entries()) await trial(name, item, i+1, blocks.length, j+1, items.length);
    if (name !== 'judgment') await recall(name, items, i+1);
  }
  if (name === 'judgment') {
    instructions('combined');
  } else if (name === 'combined') {
    deadline = calibration(log);
    instructions('main');
  } else {
    results();
  }
}

function results() {
  const m = scores(log);
  const rows = [
    [t.accuracy, m.processing_accuracy_percent+'%'],
    [t.partial, m.partial_credit_unit_mean.toFixed(3)],
    [t.load, m.partial_credit_load_total_correct + ' / ' + m.total_presented_letters +
      ' ('+(m.partial_credit_load_proportion*100).toFixed(1)+'%)'],
    [t.perfect, m.absolute_set_count+' / '+m.recall_sets],
    [t.absolute, m.absolute_item_total], [t.span,m.max_span_perfect], [t.deadline,deadline.deadline_ms+' ms']
  ];
  screen(t.results + ' · ' + person.pid, `<div class="panel" id="summary">
    <h2>${t.complete}</h2>
    <dl>${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
    ${m.processing_accuracy < threshold ? `<p class="miss">${t.low}</p>` : ''}
    ${log.some(row => row.interrupted) ? `<p class="miss">${t.warn}</p>` : ''}
    <small id="status" role="status"></small>
    <div class="actions"><button id="btnExport2" class="primary">${icon('save')} ${t.download}</button>
    <button id="back">${t.back}</button></div></div>`);
  const date = new Date();
  const stamp = date.toISOString().replace(/[-:]/g,'').replace('T','-').slice(0,15);
  const name = 'ListeningSpan_' + person.pid + '_' + stamp + '.xlsx';
  function save() {
    try {
      file ??= workbook(tables(log, person, deadline, m, date), date);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href),30000);
      $('#status').textContent = t.saved;
    } catch {
      $('#status').textContent = t.saveFailed;
    }
  }
  $('#btnExport2').onclick = save;
  $('#back').onclick = back;
  save();
}

document.addEventListener('keydown', event => {
  if (!actionKey(event) || event.key !== ' ' || event.target.closest('input,button')) return;
  const next = $('#stage .instructions .primary, #btnExport2') || (!$('#home').hidden && $('#btnContinue'));
  if (next && !next.disabled) {
    event.preventDefault();
    next.click();
  }
});

function flagInterruption() {
  if (active) active.interrupted = 1;
}
document.addEventListener('visibilitychange', flagInterruption);
window.addEventListener('blur', flagInterruption);
window.addEventListener('beforeunload', event => {
  if (person) {
    event.preventDefault();
    event.returnValue = true;
  }
});

for (const el of document.querySelectorAll('#language button')) el.onclick = () => language(el.lang);
$('#generate').onclick = newId;
newId();
language('ja');
for (const side of [-1,1]) {
  [5,11,25,16,36,49,26,12,19,7,3].forEach((height,i) => {
    const bar = document.createElementNS('http://www.w3.org/2000/svg','path');
    bar.setAttribute('d', `M${200+side*(92+i*10)} ${82-height}v${2*height}`);
    $('#waves').append(bar);
  });
}
