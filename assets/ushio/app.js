'use strict';

const $ = id => document.getElementById(id);
const WORKER_URL = new URL('worker.js', document.currentScript.src);
let files = [], analysis = false, busy = false, worker, pending, jobId = 0, clock, started;
let downloads = [];
let generation = 0;

function message(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
  if (busy) $('process-stage').textContent = text;
}

function clearDownloads() {
  for (const url of downloads) URL.revokeObjectURL(url);
  downloads = [];
  $('downloads').replaceChildren();
}

function invalidate() {
  analysis = false;
  clearDownloads();
  $('export').disabled = true;
  $('result').hidden = true;
  $('empty').hidden = false;
  $('tag').textContent = 'Belum diperiksa';
  message('');
}

function setBusy(value) {
  busy = value;
  for (const id of ['source-files', 'customer', 'invoices', 'analyze', 'export']) $(id).disabled = value;
  $('export').disabled = value || !analysis;
  $('processing').hidden = !value;
  $('cancel').hidden = !value;
  document.querySelector('main').setAttribute('aria-busy', String(value));
  clearInterval(clock);
  if (value) {
    started = performance.now();
    const tick = () => {
      const seconds = Math.floor((performance.now() - started) / 1000);
      $('process-elapsed').textContent = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
    };
    tick();
    clock = setInterval(tick, 1000);
  }
}

function stopWorker(reason) {
  generation++;
  worker?.terminate();
  worker = null;
  if (pending) {
    clearTimeout(pending.timeout);
    pending.reject(Error(reason));
    pending = null;
  }
  analysis = false;
  $('export').disabled = true;
}

function runWorker(action, data) {
  if (!worker) {
    worker = new Worker(WORKER_URL);
    worker.onmessage = event => {
      if (event.data.type === 'stage') return message(event.data.text);
      if (!pending || event.data.id !== pending.id) return;
      const job = pending;
      pending = null;
      clearTimeout(job.timeout);
      if (event.data.error) {
        stopWorker('Mesin perlu dimuat ulang.');
        job.reject(Error(event.data.error.split('\n').filter(Boolean).pop()));
      } else job.resolve(event.data.result);
    };
    worker.onerror = () => stopWorker('Mesin browser gagal dimuat. Periksa koneksi internet, lalu coba lagi.');
  }
  return new Promise((resolve, reject) => {
    const id = ++jobId;
    const timeout = setTimeout(() => stopWorker('Proses melewati batas 5 menit. Coba dengan lebih sedikit berkas.'), 300000);
    pending = { id, resolve, reject, timeout };
    const transfers = data?.files?.map(file => file.bytes) || [];
    worker.postMessage({ id, action, data }, transfers);
  });
}

function tableRows(id, rows) {
  const fragment = document.createDocumentFragment();
  for (const values of rows) {
    const row = document.createElement('tr');
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value ?? '-';
      row.append(cell);
    }
    fragment.append(row);
  }
  $(id).replaceChildren(fragment);
}

function showReport(report, ok) {
  $('empty').hidden = true;
  $('result').hidden = false;
  $('tag').textContent = ok ? 'Siap diunduh' : 'Perlu perbaikan';
  $('invoice-count').textContent = report.invoice_count || 0;
  $('shipment-count').textContent = report.counts.Sendungssummen?.kept || 0;
  $('change-count').textContent = report.changes_count || 0;
  tableRows('imports', report.imports.map(item => [item.profile, item.sheet, item.rows, item.status]));
  for (const [id, items] of [['warnings', report.warnings], ['errors-list', report.errors.map(item =>
    [item.source, item.sheet, item.row ? 'baris ' + item.row : '', item.message].filter(Boolean).join(' / '))]]) {
    $(id).replaceChildren(...items.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
  }
  $('errors').hidden = !report.errors.length;
  const changes = report.shipment_reference_changes || [];
  $('reference-changes').hidden = !changes.length;
  $('reference-title').textContent = changes.length + ' shipment dengan referensi diubah';
  tableRows('reference-rows', changes.map(item => [item.invoice + ' / ' + item.position, item.before, item.after]));
  $('result-title').focus();
}

function addDownload(bytes, type, name, label) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  downloads.push(url);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.className = 'download';
  link.textContent = label;
  $('downloads').append(link);
  return link;
}

$('source-files').addEventListener('change', () => {
  invalidate();
  files = Array.from($('source-files').files);
  $('files').replaceChildren(...files.map(file => {
    const item = document.createElement('li');
    item.textContent = file.name + ' (' + (file.size / 1024).toLocaleString('id-ID', { maximumFractionDigits: 0 }) + ' KB)';
    return item;
  }));
});
$('customer').addEventListener('change', invalidate);
$('invoices').addEventListener('input', invalidate);

$('analyze').addEventListener('click', async () => {
  invalidate();
  setBusy(true);
  const attempt = generation;
  try {
    if (!files.length) throw Error('Pilih berkas Excel terlebih dahulu.');
    if (files.length > 100 || files.reduce((sum, file) => sum + file.size, 0) > 100 * 1024 * 1024) throw Error('Pilih maksimal 100 berkas dengan total ukuran 100 MB.');
    for (const file of files) {
      if (!/\.(xlsx|xlsm|xls)$/i.test(file.name)) throw Error('Format sumber harus .xlsx, .xlsm, atau .xls.');
      if (/^(~\$|referenznummern\.xlsm$|exceltools\.xls$|acuan\.xlsx$)/i.test(file.name)) throw Error(file.name + ' bukan data faktur mentah.');
    }
    message('Membaca berkas pilihan…');
    const inputs = await Promise.all(files.map(async file => ({ name: file.name, bytes: await file.arrayBuffer() })));
    if (attempt !== generation) throw Error('Proses dibatalkan. Anda dapat mencoba kembali.');
    const result = await runWorker('analyze', { files: inputs, options: {
      customer: $('customer').value, invoices: $('invoices').value.split(/[\n,;\s]+/).filter(Boolean)
    } });
    analysis = result.ok;
    showReport(result.report, result.ok);
    message(result.ok ? 'Pemeriksaan selesai. Excel dapat diunduh.' : 'Perbaiki masalah pada data sumber, lalu periksa kembali.', !result.ok);
  } catch (error) {
    message(error.message, true);
  } finally {
    setBusy(false);
  }
});

$('export').addEventListener('click', async () => {
  clearDownloads();
  setBusy(true);
  try {
    const output = await runWorker('export');
    const excel = addDownload(output.xlsx, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', output.basename + '.xlsx', 'Unduh ulang Excel');
    addDownload(output.zip, 'application/zip', output.basename + '.zip', 'Unduh Excel + laporan (ZIP)');
    addDownload(output.html, 'text/html;charset=utf-8', 'Laporan.html', 'Unduh laporan HTML');
    addDownload(output.json, 'application/json;charset=utf-8', 'Laporan.json', 'Unduh laporan JSON');
    excel.click();
    $('tag').textContent = 'Nilai dan formula terverifikasi';
    message('Excel siap. Nilai dan formula telah dibaca ulang. Gunakan tautan unduh jika unduhan otomatis diblokir.');
  } catch (error) {
    message(error.message, true);
  } finally {
    setBusy(false);
  }
});

$('cancel').addEventListener('click', () => {
  stopWorker('Proses dibatalkan. Anda dapat mencoba kembali.');
  $('tag').textContent = 'Proses dibatalkan';
});
window.addEventListener('beforeunload', clearDownloads);
$('export').disabled = true;
