'use strict';

const scenarios = {
  standard: {},
  within: { entitled: 1_000_000 },
  cover: { cover: 5_000_000 },
  diagnostics: { diagnostic: 'room' },
  missing: { surgeon: 'unknown' },
};

const charges = [
  { id: 'surgeon', label: 'Surgeon fee', billed: 4_000_000, tariff: 'room' },
  { id: 'theatre', label: 'Operating theatre', billed: 2_000_000, tariff: 'room' },
  { id: 'nursing', label: 'Nursing', billed: 600_000, tariff: 'flat' },
  { id: 'pharmacy', label: 'Pharmacy', billed: 800_000, tariff: 'exempt' },
  { id: 'diagnostic', label: 'Diagnostic tests', billed: 600_000, tariff: 'flat' },
];
const tariffs = { room: 'Varies by room', flat: 'Flat rate', unknown: 'Unknown' };

function runScenario(name) {
  const options = scenarios[name];
  const { entitled = 500_000, cover = 20_000_000 } = options;
  const items = charges.map(item => ({ ...item, tariff: options[item.id] ?? item.tariff }));
  return calculate({ actual: 1_000_000, entitled, cover, days: 2, items });
}

function readAmount(value, label, positive = false) {
  const match = /^([0-9]{1,9})(?:\.([0-9]{1,2}))?$/.exec(value);
  if (!match) throw new RangeError(`Enter ${label} in rupees without commas, with up to two decimals.`);
  const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (positive && paise === 0) throw new RangeError(`Enter a positive value for ${label}.`);
  return paise;
}

function runCustomSample(fields) {
  const actual = readAmount(fields.get('actual'), 'the actual daily room rate', true);
  const entitled = readAmount(fields.get('entitled'), 'the daily room allowance', true);
  const cover = readAmount(fields.get('cover'), 'the available inpatient cover');
  const days = Number(fields.get('days'));
  if (!/^[0-9]{1,3}$/.test(fields.get('days')) || days < 1) {
    throw new RangeError('Enter a whole number from 1 to 999 for days at this rate.');
  }
  const items = charges.map(item => {
    const billed = readAmount(fields.get(item.id), item.label);
    if (item.tariff === 'exempt') return { ...item, billed };
    const tariff = fields.get(`${item.id}-tariff`);
    return { ...item, billed, tariff: Object.hasOwn(tariffs, tariff) ? tariff : 'unknown' };
  });
  return calculate({ actual, entitled, cover, days, items });
}

function calculate({ actual, entitled, cover, days, items }) {
  const inputs = { actual, entitled, days, cover };
  const aboveAllowance = actual > entitled;
  const rows = [{
    label: 'Room and boarding',
    billed: actual * days,
    remaining: Math.min(actual, entitled) * days,
    reason: aboveAllowance ? 'Daily room cap' : 'Within room cap',
  }];

  for (const item of items) {
    let remaining = item.billed;
    let reason;
    if (item.billed === 0) reason = 'No charge entered';
    else if (item.tariff === 'exempt') reason = 'Exempt charge';
    else if (!aboveAllowance) reason = 'Within room cap';
    else if (item.tariff === 'unknown') {
      return { inputs, review: `${item.label}: confirm whether the charge varies by room category before estimating.` };
    } else if (item.tariff === 'flat') reason = 'Flat tariff';
    else if (item.id === 'diagnostic') {
      return { inputs, review: 'PDF page 5 excludes diagnostics from the proration definition. Page 32 lists investigation expenses among room-dependent charges. Confirm how the tariff should be handled before estimating.' };
    } else {
      // Use exact integer arithmetic for the multiplication and half-up rounding to one paise.
      const numerator = BigInt(item.billed) * BigInt(entitled);
      const divisor = BigInt(actual);
      remaining = Number((numerator + divisor / 2n) / divisor);
      reason = 'Room-linked proration';
    }
    rows.push({ label: item.label, billed: item.billed, remaining, reason });
  }

  const billed = rows.reduce((total, row) => total + row.billed, 0);
  const subtotal = rows.reduce((total, row) => total + row.remaining, 0);
  const estimate = Math.min(subtotal, cover);
  return { inputs, rows, billed, deduction: billed - subtotal, coverDeduction: subtotal - estimate, estimate };
}

if (typeof module === 'object' && module.exports) module.exports = { runScenario, runCustomSample };

if (typeof document !== 'undefined') {
  const scenario = document.querySelector('#scenario');
  const custom = document.querySelector('#custom-sample');
  const inputs = document.querySelector('#inputs');
  const result = document.querySelector('#result');
  const status = document.querySelector('#status');
  const inr = new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2,
  });
  const money = paise => inr.format(paise / 100);
  const pair = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

  document.querySelector('#sample-items').innerHTML = charges.map(item => {
    const options = Object.entries(tariffs).map(([value, label]) =>
      `<option value="${value}"${value === item.tariff ? ' selected' : ''}>${label}</option>`).join('');
    const tariffField = item.tariff === 'exempt' ? '<p>Exempt from room-linked deductions</p>'
      : `<label>${item.label} tariff<select name="${item.id}-tariff">${options}</select></label>`;
    return `<div class="sample-charge"><label>${item.label} (₹)<input name="${item.id}" inputmode="decimal"
      pattern="[0-9]{1,9}([.][0-9]{1,2})?" required value="${item.billed / 100}"></label>${tariffField}</div>`;
  }).join('');

  function clearReport(message = '', style = '') {
    inputs.replaceChildren();
    result.replaceChildren();
    status.className = style;
    status.textContent = message;
  }

  function render(report, showInputs) {
    const { actual, entitled, days, cover } = report.inputs;
    inputs.innerHTML = showInputs ? [
      pair('Actual daily room rate', money(actual)), pair('Daily allowance', money(entitled)),
      pair('Stay and available cover', `${days} days · ${money(cover)}`),
    ].join('') : '';

    if (report.review) {
      result.replaceChildren();
      status.className = 'review';
      status.textContent = `Review needed. ${report.review}`;
      return;
    }

    status.className = 'sr-only';
    status.textContent = `Synthetic estimate ${money(report.estimate)}.`;
    const rows = report.rows.map(row => `<tr><th scope="row">${row.label}<span class="mobile-treatment">${row.reason}</span></th>
      <td class="money">${money(row.billed)}</td><td class="money">${money(row.billed - row.remaining)}</td>
      <td class="money">${money(row.remaining)}</td><td>${row.reason}</td></tr>`).join('');
    const subtotal = report.billed - report.deduction;
    const coverNote = report.coverDeduction
      ? ` Available cover reduces ${money(subtotal)} to ${money(report.estimate)}.`
      : '';
    const explanation = `<p>${money(report.billed)} billed − ${money(report.deduction)} in room-linked deductions = ${money(subtotal)} after the room-rent rule.${coverNote}</p>`;
    result.innerHTML = `<dl class="totals" aria-label="Synthetic totals">
      ${pair('Billed total', money(report.billed))}${pair('Room-linked deductions', money(report.deduction))}${pair('Synthetic estimate', money(report.estimate))}
      </dl>${explanation}<div class="table-scroll" tabindex="0" role="region" aria-label="Bill breakdown, scroll horizontally if needed"><table>
      <caption>Line-by-line breakdown before the available-cover cap</caption>
      <thead><tr><th scope="col">Charge</th><th scope="col" class="money">Billed</th><th scope="col" class="money">Deducted</th><th scope="col" class="money">Remaining</th><th scope="col">Treatment</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }

  function selectScenario() {
    custom.hidden = scenario.value !== 'custom';
    if (custom.hidden) render(runScenario(scenario.value), true);
    else clearReport();
  }

  custom.addEventListener('input', () => {
    if (status.textContent) clearReport('Amounts or tariffs changed. Calculate the sample to update the result.');
  });
  custom.addEventListener('submit', event => {
    event.preventDefault();
    try {
      render(runCustomSample(new FormData(custom)), true);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      clearReport(error.message, 'review');
    }
  });

  selectScenario();
  scenario.addEventListener('change', selectScenario);
  scenario.disabled = false;
}
