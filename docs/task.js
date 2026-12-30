'use strict';

const letters = 'FHJKLNPQRSTY';
const threshold = 0.8;
const timing = {first:2000, fixation:500, letter:800, feedback:500, afterRecall:1000};

function shuffled(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function plan(phase, bank) {
  if (phase === 'judgment') return [bank.judgment.map(item => ({...item, letter:''}))];
  const main = phase === 'main';
  const sizes = main ? [3,4,5,6,7].flatMap(size => [size,size,size]) : [2,2,3];
  const pool = main ? shuffled(bank.main) : bank.combined;
  let offset = 0;
  const sets = sizes.map(size => {
    const set = pool.slice(offset, offset + size);
    offset += size;
    return set.map(item => ({...item, letter:letters[Math.floor(Math.random() * letters.length)]}));
  });
  return main ? shuffled(sets) : sets;
}

// Reading Span uses all phase-one judgments, including incorrect responses, and the population SD.
function calibration(log) {
  const times = log.filter(row => row.stage === 'judgment').map(row => row.rt_ms);
  const n = times.length;
  const mean = times.reduce((sum, rt) => sum + rt, 0) / n;
  const sd = Math.sqrt(times.reduce((sum, rt) => sum + (rt - mean) ** 2, 0) / n);
  return {deadline_ms:Math.min(5000, Math.max(1500, Math.round(mean + 2.5 * sd))),
    practice_rt_mean_ms:Math.round(mean), practice_rt_sd_ms:Math.round(sd), practice_trials:n};
}

function scoreRecall(targets, answers) {
  const hits = targets.filter((letter, i) => letter === answers[i]).length;
  return {target:targets.join(' '), recall_answers:answers.join(' '),
    recall_partial:hits / targets.length, recall_absolute:Number(hits === targets.length)};
}

function scores(log) {
  const judgments = log.filter(row => row.phase === 'main');
  const recall = log.filter(row => row.phase === 'recall');
  const perfect = recall.filter(row => row.recall_absolute);
  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
  const count = sum(recall,'set_size');
  const load = recall.reduce((total, row) => total + Math.round(row.recall_partial * row.set_size), 0);
  const accuracy = sum(judgments,'response') / judgments.length;
  return {
    processing_accuracy:accuracy,
    processing_accuracy_percent:(accuracy * 100).toFixed(1),
    judged_trials:judgments.length,
    partial_credit_unit_mean:sum(recall,'recall_partial') / recall.length,
    partial_credit_load_total_correct:load,
    partial_credit_load_proportion:load / count,
    absolute_set_count:perfect.length,
    absolute_item_total:sum(perfect,'set_size'),
    max_span_perfect:Math.max(0, ...perfect.map(row => row.set_size)),
    recall_sets:recall.length, total_presented_letters:count
  };
}

const trialColumns = [
  'phase','participant_name','pid','set_index','set_size','trial_in_set','sentence','target',
  'is_plausible','response','rt_ms','speed_error','recall_answers','recall_partial',
  'recall_absolute','processing_accuracy',
  'stage','item_id','choice','audio_ms','onset_to_response_ms','early_presses','interrupted','audio_retries'
];

function tables(log, person, deadline, metrics, date) {
  const meta = {
    participant_name:person.participant_name, pid:person.pid, ...metrics, ...deadline,
    partial_credit_mean_legacy:metrics.partial_credit_unit_mean,
    absolute_total_legacy:metrics.absolute_set_count,
    load_based_total_legacy:metrics.partial_credit_load_total_correct,
    max_span_legacy:metrics.max_span_perfect,
    exported_at:date.toISOString(), modality:'listening', rt_origin:'audio_end',
    language:person.language, version:'1.0', voice:'Kokoro-en-v0.19 sid 0',
    below_80:Number(metrics.processing_accuracy < threshold),
    interrupted_rows:log.filter(row => row.interrupted).length,
    audio_retries:log.reduce((sum, row) => sum + (row.audio_retries || 0), 0),
    practice_restarts:person.restarts
  };
  const setStats = [['set_size','n_sets','partial_mean','absolute_count']];
  for (const size of [3,4,5,6,7]) {
    const rows = log.filter(row => row.phase === 'recall' && row.set_size === size);
    if (rows.length) setStats.push([size, rows.length,
      rows.reduce((total, row) => total + row.recall_partial, 0) / rows.length,
      rows.filter(row => row.recall_absolute).length]);
  }
  return {
    trial_log:[trialColumns, ...log.map(row => trialColumns.map(key => row[key] ?? person[key] ?? ''))],
    summary:[['metric','value'], ...Object.entries(meta)],
    set_stats:setStats
  };
}

if (typeof module !== 'undefined') module.exports = {plan, calibration, scoreRecall, scores, tables, timing, threshold};
