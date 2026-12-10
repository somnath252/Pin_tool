import type {
  DownloadItem,
  DownloadTask,
  ExtractSuccessResponse,
} from '../shared/types';
import { SHOWCASE_PINS } from '../shared/showcase';
import { formatBytes, formatDuration, sanitizeFilename } from '../shared/parsers';
import { extractPinMedia, submitDmcaNotice } from '../lib/apiClient';
import { executeSegmentedDownload } from '../lib/downloadManager';
import { buildAndDownloadBrowserZip, MAX_BATCH_ZIP_ITEMS } from '../lib/zipBuilder';

type SampleMode = 'video' | 'image' | 'gif' | 'board';

function safeMediaSrc(url: string): string {
  if (url.startsWith('/') || url.startsWith('https://')) {
    return url;
  }
  return '';
}

function materialIcon(name: string, className: string, filled = false): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = `material-symbols-outlined ${className}`;
  span.setAttribute('aria-hidden', 'true');
  if (filled) {
    span.style.fontVariationSettings = "'FILL' 1";
  }
  span.textContent = name;
  return span;
}

export function initPinGlassClient(): void {
  const pinForm = document.getElementById('pin-form') as HTMLFormElement | null;
  const urlInput = document.getElementById('pin-url-input') as HTMLInputElement | null;
  const clearBtn = document.getElementById('clear-url-btn') as HTMLButtonElement | null;
  const pasteBtn = document.getElementById('paste-btn') as HTMLButtonElement | null;
  const fetchBtn = document.getElementById('fetch-btn') as HTMLButtonElement | null;
  const fetchBtnLabel = document.getElementById('fetch-btn-label');
  const statusFeedback = document.getElementById('status-feedback');

  const errorBanner = document.getElementById('error-banner');
  const errorMessage = document.getElementById('error-message');
  const errorMeta = document.getElementById('error-meta');

  const singlePinView = document.getElementById('single-pin-view');
  const boardBatchView = document.getElementById('board-batch-view');

  const previewImg = document.getElementById('preview-img') as HTMLImageElement | null;
  const previewBadgeIcon = document.getElementById('preview-badge-icon');
  const previewBadgeText = document.getElementById('preview-badge-text');
  const previewExtBadge = document.getElementById('preview-ext-badge');
  const previewCreator = document.getElementById('preview-creator');
  const previewBoard = document.getElementById('preview-board');
  const previewModalTrigger = document.getElementById('preview-modal-trigger');

  const resultTitle = document.getElementById('result-title');
  const resultMeta = document.getElementById('result-meta');
  const resultStatusText = document.getElementById('result-status-text');
  const hlsHelperBox = document.getElementById('hls-helper-box');
  const hlsFfmpegCmd = document.getElementById('hls-ffmpeg-cmd');
  const copyFfmpegBtn = document.getElementById('copy-ffmpeg-btn');
  const downloadOptionsEl = document.getElementById('download-options');
  const copyDirectBtn = document.getElementById('copy-direct-btn');
  const copyDirectLabel = document.getElementById('copy-direct-label');
  const bundleSingleZipBtn = document.getElementById('bundle-single-zip-btn') as HTMLButtonElement | null;

  const boardTitleEl = document.getElementById('board-title');
  const boardMetaEl = document.getElementById('board-meta');
  const boardPinGrid = document.getElementById('board-pin-grid');
  const boardSelectToggle = document.getElementById('board-select-toggle');
  const boardDownloadZipBtn = document.getElementById('board-download-zip-btn') as HTMLButtonElement | null;
  const boardDownloadZipLabel = document.getElementById('board-download-zip-label');
  const boardSelectionSummary = document.getElementById('board-selection-summary');

  const queueSection = document.getElementById('download-queue-section');
  const queueListEl = document.getElementById('download-queue-list');
  const clearQueueBtn = document.getElementById('clear-queue-btn');

  const previewDialog = document.getElementById('preview-dialog') as HTMLDialogElement | null;
  const closePreviewDialog = document.getElementById('close-preview-dialog');
  const previewDialogTitle = document.getElementById('preview-dialog-title');
  const previewDialogMeta = document.getElementById('preview-dialog-meta');
  const previewDialogImg = document.getElementById('preview-dialog-img') as HTMLImageElement | null;
  const previewDialogUrl = document.getElementById('preview-dialog-url');
  const previewDialogDownload = document.getElementById('preview-dialog-download');
  const previewDialogDownloadLabel = document.getElementById('preview-dialog-download-label');

  const dmcaDialog = document.getElementById('dmca-dialog') as HTMLDialogElement | null;
  const openDmcaBtn = document.getElementById('open-dmca-btn');
  const closeDmcaDialog = document.getElementById('close-dmca-dialog');
  const cancelDmcaBtn = document.getElementById('cancel-dmca-btn');
  const dmcaForm = document.getElementById('dmca-form') as HTMLFormElement | null;
  const dmcaFeedback = document.getElementById('dmca-feedback');

  const modeTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.mode-tab'));
  const sampleChips = Array.from(document.querySelectorAll<HTMLButtonElement>('.sample-chip'));

  let currentResult: ExtractSuccessResponse | null = null;
  let currentPreviewItem: DownloadItem | null = null;
  const selectedBoardIndices = new Set<number>();
  let tasks: DownloadTask[] = [];
  const abortMap = new Map<string, AbortController>();

  function setStatus(text: string): void {
    if (statusFeedback) statusFeedback.textContent = text;
  }

  function showError(code: string, message: string, hint?: string): void {
    if (!errorBanner || !errorMessage || !errorMeta) return;
    errorBanner.hidden = false;
    errorMessage.textContent = message;
    errorMeta.textContent = hint ? `${code} • ${hint}` : code;
  }

  function hideError(): void {
    if (errorBanner) errorBanner.hidden = true;
  }

  function syncActiveModeTab(mode: SampleMode): void {
    for (const tab of modeTabs) {
      const isSelected = tab.dataset.mode === mode;
      tab.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      if (isSelected) {
        tab.classList.add('bg-light-primary', 'text-light-on-primary', 'shadow-sm');
        tab.classList.remove('text-light-on-surface-variant', 'hover:text-light-on-surface');
      } else {
        tab.classList.remove('bg-light-primary', 'text-light-on-primary', 'shadow-sm');
        tab.classList.add('text-light-on-surface-variant', 'hover:text-light-on-surface');
      }
    }
  }

  function openPreview(item: DownloadItem): void {
    if (!previewDialog || !currentResult) return;
    currentPreviewItem = item;
    if (previewDialogTitle) previewDialogTitle.textContent = item.title || currentResult.title;
    if (previewDialogMeta) {
      previewDialogMeta.textContent = `${item.label} • ${item.width} × ${item.height} • ${formatBytes(item.approx_bytes)}`;
    }
    if (previewDialogImg) {
      previewDialogImg.src = safeMediaSrc(item.thumbnail_url || currentResult.thumbnail_url);
      previewDialogImg.alt = item.title || currentResult.title;
    }
    if (previewDialogUrl) previewDialogUrl.textContent = item.direct_url;
    if (previewDialogDownloadLabel) {
      previewDialogDownloadLabel.textContent = `Download ${item.ext.toUpperCase()}`;
    }
    previewDialog.showModal();
  }

  function renderQueue(): void {
    if (!queueSection || !queueListEl) return;
    if (tasks.length === 0) {
      queueSection.hidden = true;
      queueListEl.replaceChildren();
      return;
    }

    queueSection.hidden = false;
    const frag = document.createDocumentFragment();

    for (const task of tasks) {
      const card = document.createElement('div');
      card.className =
        'p-gutter-md rounded-lg bg-light-surface-container-low/70 border border-light-outline-variant/60 flex flex-col gap-2';

      const topRow = document.createElement('div');
      topRow.className = 'flex flex-wrap items-center justify-between gap-gutter-sm';

      const leftInfo = document.createElement('div');
      leftInfo.className = 'flex items-center gap-gutter-sm min-w-0';

      const iconWrap = document.createElement('span');
      iconWrap.className =
        'inline-flex items-center justify-center w-8 h-8 rounded-full bg-light-surface-container text-light-primary shrink-0';
      iconWrap.appendChild(
        materialIcon(task.kind === 'zip' ? 'folder_zip' : 'download', 'text-title-md')
      );

      const textCol = document.createElement('div');
      textCol.className = 'flex flex-col min-w-0';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'font-body text-label-lg text-light-on-surface truncate';
      titleSpan.textContent = task.filename;

      const metaSpan = document.createElement('span');
      metaSpan.className = 'font-mono text-mono-sm text-light-on-surface-variant tabular-nums';
      const speedPart = task.speedBps > 0 ? ` • ${formatBytes(task.speedBps)}/s` : '';
      const segPart = task.segments.length > 1 ? ` • ${task.segments.length} segments` : '';
      const statusText =
        task.status === 'completed'
          ? 'Completed'
          : task.status === 'assembling'
            ? 'Assembling'
            : task.status === 'downloading'
              ? 'Streaming'
              : task.status === 'error'
                ? `Failed (${task.errorMessage || 'Error'})`
                : 'Cancelled';
      metaSpan.textContent = `${statusText} • ${formatBytes(task.receivedBytes)}${
        task.totalBytes > 0 ? ` / ${formatBytes(task.totalBytes)}` : ''
      }${speedPart}${segPart}`;

      textCol.append(titleSpan, metaSpan);
      leftInfo.append(iconWrap, textCol);

      const rightControls = document.createElement('div');
      rightControls.className = 'flex items-center gap-gutter-xs shrink-0';

      if (task.status === 'completed') {
        const donePill = document.createElement('span');
        donePill.className = 'inline-flex items-center gap-1 font-body text-label-md text-success';
        donePill.append(materialIcon('check_circle', 'text-body-lg'), document.createTextNode('Saved'));
        rightControls.appendChild(donePill);
      } else if (task.status === 'downloading' || task.status === 'assembling') {
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className =
          'px-3 py-1 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-label-md text-light-on-surface hover:bg-light-surface-container cursor-pointer';
        cancelBtn.textContent = 'Cancel';
        cancelBtn.addEventListener('click', () => {
          abortMap.get(task.id)?.abort();
        });
        rightControls.appendChild(cancelBtn);
      }

      topRow.append(leftInfo, rightControls);

      // Multi-segment progress track
      const barRow = document.createElement('div');
      barRow.className = 'flex items-center gap-2';

      const segmentsWrap = document.createElement('div');
      segmentsWrap.className = 'flex-1 flex items-center gap-1 h-2';

      const segList =
        task.segments.length > 0
          ? task.segments
          : [{ id: 0, start: 0, end: 1, received: task.progress, done: task.status === 'completed' }];

      for (const seg of segList) {
        const segTrack = document.createElement('div');
        segTrack.className = 'flex-1 h-full rounded-full bg-light-surface-container-highest overflow-hidden';
        const segFill = document.createElement('div');
        const segTotal = Math.max(seg.end - seg.start + 1, 1);
        const pct =
          task.status === 'completed' || seg.done
            ? 100
            : task.kind === 'zip'
              ? seg.received > 0
                ? 65
                : 0
              : Math.min(100, Math.round((seg.received / segTotal) * 100));
        segFill.className = `h-full rounded-full transition-all duration-150 ${
          task.status === 'error'
            ? 'bg-light-error'
            : task.status === 'completed'
              ? 'bg-success'
              : 'bg-light-primary'
        }`;
        segFill.style.width = `${pct}%`;
        segTrack.appendChild(segFill);
        segmentsWrap.appendChild(segTrack);
      }

      const pctLabel = document.createElement('span');
      pctLabel.className = 'font-mono text-mono-sm text-light-on-surface-variant tabular-nums w-10 text-right';
      pctLabel.textContent = `${task.progress}%`;

      barRow.append(segmentsWrap, pctLabel);
      card.append(topRow, barRow);
      frag.appendChild(card);
    }

    queueListEl.replaceChildren(frag);
  }

  function updateTask(taskId: string, patch: Partial<DownloadTask>): void {
    tasks = tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t));
    renderQueue();
  }

  function triggerSingleDownload(item: DownloadItem, buttonEl?: HTMLButtonElement): void {
    const taskId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const baseTitle = item.title || currentResult?.title || 'pinglass_media';
    const filename = sanitizeFilename(`${baseTitle}_${item.width}x${item.height}`, item.ext);
    const controller = new AbortController();
    abortMap.set(taskId, controller);

    const newTask: DownloadTask = {
      id: taskId,
      filename,
      label: item.label,
      ext: item.ext,
      kind: 'single',
      proxyUrl: item.signed_proxy_url,
      status: 'downloading',
      progress: 0,
      receivedBytes: 0,
      totalBytes: item.approx_bytes,
      speedBps: 0,
      etaSec: null,
      segments: [],
      retryCount: 0,
      createdAt: Date.now(),
    };
    tasks = [newTask, ...tasks];
    renderQueue();

    const labelSpan = buttonEl?.querySelector('span:last-child');
    const originalLabel = labelSpan?.textContent || '';
    if (labelSpan) labelSpan.textContent = 'Saving...';
    setStatus(`Streaming ${item.label} via signed multi-segment proxy...`);

    void executeSegmentedDownload(item.signed_proxy_url, filename, controller.signal, {
      onUpdate: (patch) => updateTask(taskId, patch),
    })
      .then(() => {
        if (labelSpan) {
          labelSpan.textContent = 'Saved!';
          window.setTimeout(() => {
            labelSpan.textContent = originalLabel;
          }, 1600);
        }
        setStatus(`Saved ${filename} directly to your browser`);
      })
      .catch((err: unknown) => {
        if (labelSpan) labelSpan.textContent = originalLabel;
        if (controller.signal.aborted) {
          updateTask(taskId, { status: 'cancelled', speedBps: 0, etaSec: null });
        } else {
          const msg = err instanceof Error ? err.message : 'Stream failed';
          updateTask(taskId, { status: 'error', errorMessage: msg, speedBps: 0, etaSec: null });
          setStatus(`Download failed: ${msg}`);
        }
      })
      .finally(() => {
        abortMap.delete(taskId);
      });
  }

  function triggerZipBundle(itemsToZip: DownloadItem[], archiveTitle: string): void {
    if (itemsToZip.length === 0) return;

    const taskId = `zip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const filename = sanitizeFilename(`${archiveTitle}_pinglass_batch`, 'zip');
    const controller = new AbortController();
    abortMap.set(taskId, controller);

    const newTask: DownloadTask = {
      id: taskId,
      filename,
      label: `Browser ZIP (${itemsToZip.length} files)`,
      ext: 'zip',
      kind: 'zip',
      itemCount: itemsToZip.length,
      status: 'downloading',
      progress: 0,
      receivedBytes: 0,
      totalBytes: itemsToZip.reduce((sum, i) => sum + i.approx_bytes, 0),
      speedBps: 0,
      etaSec: null,
      segments: [],
      retryCount: 0,
      createdAt: Date.now(),
    };
    tasks = [newTask, ...tasks];
    renderQueue();
    setStatus(`Assembling ${itemsToZip.length}-file ZIP in browser memory (0 MB server disk)...`);

    void buildAndDownloadBrowserZip({
      items: itemsToZip,
      archiveTitle,
      signal: controller.signal,
      onUpdate: (patch) => updateTask(taskId, patch),
    })
      .then(({ fileCount }) => {
        setStatus(`Browser ZIP ready (${fileCount} files bundled via fflate)`);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          updateTask(taskId, { status: 'cancelled', speedBps: 0, etaSec: null });
        } else {
          const msg = err instanceof Error ? err.message : 'ZIP assembly failed';
          updateTask(taskId, { status: 'error', errorMessage: msg, speedBps: 0, etaSec: null });
          setStatus(`ZIP error: ${msg}`);
        }
      })
      .finally(() => {
        abortMap.delete(taskId);
      });
  }

  function updateBoardSelectionUi(): void {
    if (!currentResult || currentResult.media_type !== 'board') return;
    const total = currentResult.items.length;
    const count = selectedBoardIndices.size;

    if (boardDownloadZipBtn) boardDownloadZipBtn.disabled = count === 0;
    if (boardDownloadZipLabel) {
      boardDownloadZipLabel.textContent = `Download ZIP (${count} ${count === 1 ? 'file' : 'files'})`;
    }
    if (boardSelectToggle) {
      const span = boardSelectToggle.querySelector('span');
      if (span) span.textContent = count === total ? 'Clear Selection' : 'Select All';
    }
    if (boardSelectionSummary) {
      boardSelectionSummary.textContent = `${count} of ${total} selected • Max ${MAX_BATCH_ZIP_ITEMS} pins per browser ZIP`;
    }
  }

  function renderBoardResult(res: ExtractSuccessResponse): void {
    if (singlePinView) singlePinView.hidden = true;
    if (boardBatchView) boardBatchView.hidden = false;

    selectedBoardIndices.clear();
    for (const item of res.items) {
      selectedBoardIndices.add(item.index);
    }

    if (boardTitleEl) boardTitleEl.textContent = res.title;
    if (boardMetaEl) {
      boardMetaEl.textContent = `${res.creator} • ${res.items.length} public pins • ${
        res.cached ? '6h KV Cache Hit' : 'Zero-disk fflate ZIP'
      }`;
    }

    if (boardPinGrid) {
      const frag = document.createDocumentFragment();
      for (const item of res.items) {
        const card = document.createElement('div');
        card.className =
          'flex flex-col rounded-lg overflow-hidden bg-light-surface-container-low/70 border border-light-primary/35 transition duration-150 ease-out';

        const mediaWrap = document.createElement('div');
        mediaWrap.className = 'relative aspect-[3/4] w-full overflow-hidden bg-light-surface-container';

        const img = document.createElement('img');
        img.src = safeMediaSrc(item.thumbnail_url || res.thumbnail_url);
        img.alt = item.title || item.label;
        img.referrerPolicy = 'no-referrer';
        img.className = 'w-full h-full object-cover';

        const overlay = document.createElement('div');
        overlay.className =
          'absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-light-on-surface/90 via-light-on-surface/55 to-transparent flex items-end justify-between gap-2';

        const info = document.createElement('div');
        info.className = 'min-w-0';
        const titleP = document.createElement('p');
        titleP.className = 'font-body text-label-md text-light-surface-container-lowest truncate';
        titleP.textContent = item.title || `Pin #${item.index + 1}`;
        const dimP = document.createElement('p');
        dimP.className = 'font-mono text-mono-sm text-light-surface-container-low tabular-nums';
        dimP.textContent = `${item.ext.toUpperCase()} • ${item.width}×${item.height}`;
        info.append(titleP, dimP);

        const inspectBtn = document.createElement('button');
        inspectBtn.type = 'button';
        inspectBtn.setAttribute('aria-label', `Inspect ${item.title || `Pin ${item.index + 1}`}`);
        inspectBtn.className =
          'inline-flex items-center justify-center w-8 h-8 rounded-full bg-light-surface-container-lowest/90 text-light-primary hover:scale-105 transition shrink-0 cursor-pointer';
        inspectBtn.appendChild(materialIcon('open_in_full', 'text-body-lg'));
        inspectBtn.addEventListener('click', () => openPreview(item));

        overlay.append(info, inspectBtn);
        mediaWrap.append(img, overlay);

        const footer = document.createElement('div');
        footer.className = 'p-3 flex items-center justify-between gap-2 bg-light-surface-container-lowest/85';

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.setAttribute('aria-pressed', 'true');
        toggleBtn.setAttribute('aria-label', `Toggle ${item.title || `Pin ${item.index + 1}`} for ZIP`);
        toggleBtn.className =
          'inline-flex items-center gap-1.5 font-body text-label-md text-light-on-surface cursor-pointer';

        const checkIcon = materialIcon('check_box', 'text-title-md text-light-primary');
        const checkLabel = document.createElement('span');
        checkLabel.textContent = 'Included';
        toggleBtn.append(checkIcon, checkLabel);

        toggleBtn.addEventListener('click', () => {
          if (selectedBoardIndices.has(item.index)) {
            selectedBoardIndices.delete(item.index);
            toggleBtn.setAttribute('aria-pressed', 'false');
            checkIcon.textContent = 'check_box_outline_blank';
            checkLabel.textContent = 'Select';
            card.classList.remove('border-light-primary/35');
            card.classList.add('border-light-outline-variant/60');
          } else {
            selectedBoardIndices.add(item.index);
            toggleBtn.setAttribute('aria-pressed', 'true');
            checkIcon.textContent = 'check_box';
            checkLabel.textContent = 'Included';
            card.classList.add('border-light-primary/35');
            card.classList.remove('border-light-outline-variant/60');
          }
          updateBoardSelectionUi();
        });

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className =
          'inline-flex items-center gap-1 px-3 py-1 rounded-full bg-light-surface-container-low hover:bg-light-surface-container border border-light-outline-variant/60 font-body text-label-md text-light-on-surface cursor-pointer';
        saveBtn.append(
          materialIcon('download', 'text-body-md text-light-primary'),
          document.createElement('span')
        );
        saveBtn.lastElementChild!.textContent = 'Save';
        saveBtn.addEventListener('click', () => triggerSingleDownload(item, saveBtn));

        footer.append(toggleBtn, saveBtn);
        card.append(mediaWrap, footer);
        frag.appendChild(card);
      }
      boardPinGrid.replaceChildren(frag);
    }

    updateBoardSelectionUi();
  }

  function renderSinglePinResult(res: ExtractSuccessResponse): void {
    if (singlePinView) singlePinView.hidden = false;
    if (boardBatchView) boardBatchView.hidden = true;

    const primary = res.items[0];
    if (previewImg) {
      previewImg.src = safeMediaSrc(res.thumbnail_url);
      previewImg.alt = res.title;
    }

    if (previewBadgeIcon) {
      previewBadgeIcon.textContent =
        res.media_type === 'video' ? 'videocam' : res.media_type === 'gif' ? 'animation' : 'photo_camera';
    }
    if (previewBadgeText && primary) {
      const dur = formatDuration(primary.duration_sec);
      if (res.media_type === 'video') {
        previewBadgeText.textContent = dur ? `${dur} • ${primary.width}p` : `${primary.width}×${primary.height}`;
      } else if (res.media_type === 'gif') {
        previewBadgeText.textContent = 'GIF • 60 fps';
      } else {
        previewBadgeText.textContent = primary.width >= 1800 ? 'HD Photo • 2K' : `HD • ${primary.width}w`;
      }
    }
    if (previewExtBadge && primary) {
      previewExtBadge.textContent = primary.ext.toUpperCase();
    }
    if (previewCreator) previewCreator.textContent = res.creator;
    if (previewBoard) previewBoard.textContent = res.board_name;

    if (resultTitle) resultTitle.textContent = res.title;
    if (resultMeta && primary) {
      const cacheTag = res.cached ? 'Cached 6h' : 'Ready to save';
      resultMeta.textContent = `Pin ID ${res.pin_id} • ${primary.width} × ${primary.height} • ${cacheTag}`;
    }
    if (resultStatusText) {
      resultStatusText.textContent = res.cached ? 'Cached Hit' : 'Extracted';
    }

    if (hlsHelperBox && hlsFfmpegCmd) {
      if (res.hls_only && res.hls_ffmpeg_command) {
        hlsHelperBox.hidden = false;
        hlsFfmpegCmd.textContent = res.hls_ffmpeg_command;
      } else {
        hlsHelperBox.hidden = true;
      }
    }

    if (downloadOptionsEl) {
      const frag = document.createDocumentFragment();
      res.items.forEach((item, idx) => {
        const isPrimary = idx === 0;
        const row = document.createElement('div');
        row.className = `flex flex-wrap items-center justify-between gap-gutter-md p-gutter-md rounded-lg transition duration-150 ease-out ${
          isPrimary
            ? 'bg-light-surface-container-low/80 border border-light-primary/30 hover:border-light-primary/60'
            : 'bg-light-surface-container-lowest/75 border border-light-outline-variant/60 hover:border-light-primary/40'
        }`;

        const left = document.createElement('div');
        left.className = 'flex items-center gap-gutter-md min-w-0';

        const iconCircle = document.createElement('span');
        iconCircle.className = `inline-flex items-center justify-center w-10 h-10 rounded-full shrink-0 ${
          isPrimary
            ? 'bg-light-primary text-light-on-primary'
            : 'bg-light-surface-container text-light-primary'
        }`;
        const iconName =
          item.type === 'video' ? (isPrimary ? 'movie' : 'hd') : item.type === 'gif' ? 'gif_box' : 'image';
        iconCircle.appendChild(materialIcon(iconName, 'text-title-lg'));

        const info = document.createElement('div');
        info.className = 'flex flex-col min-w-0';
        const labelEl = document.createElement('span');
        labelEl.className = 'font-body text-title-md text-light-on-surface truncate';
        labelEl.textContent = item.label;
        const subEl = document.createElement('span');
        subEl.className = 'font-mono text-mono-sm text-light-on-surface-variant tabular-nums';
        subEl.textContent = `${item.ext.toUpperCase()} • ${item.width} × ${item.height} • ${formatBytes(
          item.approx_bytes
        )}`;
        info.append(labelEl, subEl);
        left.append(iconCircle, info);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `download-action inline-flex items-center justify-center gap-gutter-sm px-5 py-2.5 rounded-full active:scale-95 transition duration-150 ease-out whitespace-nowrap shrink-0 cursor-pointer ${
          isPrimary
            ? 'bg-light-primary text-light-on-primary shadow-md shadow-light-primary/20 hover:bg-light-primary-container'
            : 'bg-light-surface-container-lowest border border-light-outline-variant/80 text-light-on-surface hover:bg-light-surface-container-low'
        }`;

        btn.appendChild(materialIcon('download', `text-title-md ${isPrimary ? '' : 'text-light-primary'}`));
        const btnLabel = document.createElement('span');
        btnLabel.className = 'font-body text-label-lg';
        btnLabel.textContent = isPrimary
          ? `Download ${item.ext.toUpperCase()}`
          : `Save ${item.ext.toUpperCase()}`;
        btn.appendChild(btnLabel);

        btn.addEventListener('click', () => triggerSingleDownload(item, btn));

        row.append(left, btn);
        frag.appendChild(row);
      });

      downloadOptionsEl.replaceChildren(frag);
    }
  }

  async function runExtraction(targetUrl: string): Promise<void> {
    hideError();
    if (fetchBtn) fetchBtn.disabled = true;
    if (fetchBtnLabel) fetchBtnLabel.textContent = 'Fetching...';
    setStatus('Running dual-layer Pin extraction...');

    try {
      const res = await extractPinMedia(targetUrl);
      if (!res.ok) {
        showError(res.code, res.message, res.hint);
        setStatus('Extraction blocked or invalid URL');
        return;
      }

      currentResult = res;
      syncActiveModeTab(res.media_type);
      if (res.media_type === 'board') {
        renderBoardResult(res);
        setStatus(`Extracted ${res.items.length} public pins — ready for fflate ZIP`);
      } else {
        renderSinglePinResult(res);
        setStatus('Pin extracted — choose a format below');
      }
    } catch {
      showError('error.upstream.network', 'Could not reach the extraction API.');
      setStatus('Network error during extraction');
    } finally {
      if (fetchBtn) fetchBtn.disabled = false;
      if (fetchBtnLabel) fetchBtnLabel.textContent = 'Fetch Pin';
    }
  }

  // Event bindings
  modeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const mode = (tab.dataset.mode as SampleMode) || 'video';
      const sampleUrl = SHOWCASE_PINS[mode].sampleUrl;
      if (urlInput) urlInput.value = sampleUrl;
      void runExtraction(sampleUrl);
    });
  });

  sampleChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      const mode = (chip.dataset.sample as SampleMode) || 'video';
      const sampleUrl = SHOWCASE_PINS[mode].sampleUrl;
      if (urlInput) urlInput.value = sampleUrl;
      void runExtraction(sampleUrl);
    });
  });

  clearBtn?.addEventListener('click', () => {
    if (urlInput) {
      urlInput.value = '';
      urlInput.focus();
    }
    hideError();
    setStatus('Paste a pinterest.com, pin.it, or public board link');
  });

  pasteBtn?.addEventListener('click', async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = (await navigator.clipboard.readText()).trim();
        if (text && urlInput) {
          urlInput.value = text;
          setStatus('Link pasted — click Fetch Pin');
          return;
        }
      }
    } catch {
      // Clipboard blocked in sandboxed iframe
    }
    setStatus('Clipboard unavailable — paste using Ctrl/Cmd+V');
  });

  pinForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    void runExtraction(urlInput?.value ?? '');
  });

  previewModalTrigger?.addEventListener('click', () => {
    if (currentResult?.items[0]) {
      openPreview(currentResult.items[0]);
    }
  });

  closePreviewDialog?.addEventListener('click', () => previewDialog?.close());
  previewDialog?.addEventListener('click', (e) => {
    if (e.target === previewDialog) previewDialog.close();
  });
  previewDialogDownload?.addEventListener('click', () => {
    if (currentPreviewItem) {
      triggerSingleDownload(currentPreviewItem);
      previewDialog?.close();
    }
  });

  copyDirectBtn?.addEventListener('click', async () => {
    const direct = currentResult?.items[0]?.direct_url;
    if (!direct) return;
    try {
      await navigator.clipboard.writeText(direct);
    } catch {
      // Ignore
    }
    if (copyDirectLabel) {
      const prev = copyDirectLabel.textContent;
      copyDirectLabel.textContent = 'Direct URL Copied';
      window.setTimeout(() => {
        copyDirectLabel.textContent = prev || 'Copy Direct Stream URL';
      }, 1600);
    }
  });

  copyFfmpegBtn?.addEventListener('click', async () => {
    if (!currentResult?.hls_ffmpeg_command) return;
    try {
      await navigator.clipboard.writeText(currentResult.hls_ffmpeg_command);
      if (copyFfmpegBtn) {
        copyFfmpegBtn.textContent = 'Copied!';
        window.setTimeout(() => {
          copyFfmpegBtn.textContent = 'Copy ffmpeg';
        }, 1600);
      }
    } catch {
      // Ignore
    }
  });

  bundleSingleZipBtn?.addEventListener('click', () => {
    if (!currentResult) return;
    triggerZipBundle(currentResult.items, currentResult.title);
  });

  boardSelectToggle?.addEventListener('click', () => {
    if (!currentResult || currentResult.media_type !== 'board') return;
    const allSelected = selectedBoardIndices.size === currentResult.items.length;
    selectedBoardIndices.clear();
    if (!allSelected) {
      for (const item of currentResult.items) selectedBoardIndices.add(item.index);
    }
    // Re-render toggle icons cleanly
    const cards = boardPinGrid?.children ? Array.from(boardPinGrid.children) : [];
    cards.forEach((card, idx) => {
      const isIncluded = selectedBoardIndices.has(idx);
      const toggleBtn = card.querySelector('button[aria-pressed]');
      if (toggleBtn) {
        toggleBtn.setAttribute('aria-pressed', isIncluded ? 'true' : 'false');
        const icon = toggleBtn.querySelector('.material-symbols-outlined');
        const label = toggleBtn.querySelector('span:last-child');
        if (icon) icon.textContent = isIncluded ? 'check_box' : 'check_box_outline_blank';
        if (label) label.textContent = isIncluded ? 'Included' : 'Select';
      }
      card.classList.toggle('border-light-primary/35', isIncluded);
      card.classList.toggle('border-light-outline-variant/60', !isIncluded);
    });
    updateBoardSelectionUi();
  });

  boardDownloadZipBtn?.addEventListener('click', () => {
    if (!currentResult || currentResult.media_type !== 'board') return;
    const chosen = currentResult.items.filter((item) => selectedBoardIndices.has(item.index));
    triggerZipBundle(chosen, currentResult.title);
  });

  clearQueueBtn?.addEventListener('click', () => {
    tasks = tasks.filter(
      (t) => t.status === 'downloading' || t.status === 'assembling' || t.status === 'queued'
    );
    renderQueue();
  });

  // DMCA Modal handlers
  openDmcaBtn?.addEventListener('click', () => {
    if (dmcaFeedback) dmcaFeedback.hidden = true;
    dmcaDialog?.showModal();
  });
  closeDmcaDialog?.addEventListener('click', () => dmcaDialog?.close());
  cancelDmcaBtn?.addEventListener('click', () => dmcaDialog?.close());
  dmcaDialog?.addEventListener('click', (e) => {
    if (e.target === dmcaDialog) dmcaDialog.close();
  });

  dmcaForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameInput = document.getElementById('dmca-name') as HTMLInputElement;
    const emailInput = document.getElementById('dmca-email') as HTMLInputElement;
    const targetInput = document.getElementById('dmca-url') as HTMLInputElement;
    const descInput = document.getElementById('dmca-desc') as HTMLTextAreaElement;
    const goodFaithInput = document.getElementById('dmca-good-faith') as HTMLInputElement;

    try {
      const res = await submitDmcaNotice({
        reporterName: nameInput.value,
        reporterEmail: emailInput.value,
        targetUrl: targetInput.value,
        description: descInput.value,
        goodFaithConfirmed: goodFaithInput.checked,
      });

      if (dmcaFeedback) {
        dmcaFeedback.hidden = false;
        dmcaFeedback.className = res.ok
          ? 'p-3 rounded-lg text-body-md bg-emerald-50 border border-emerald-200 text-emerald-900'
          : 'p-3 rounded-lg text-body-md bg-light-error-container text-light-on-error-container';
        dmcaFeedback.textContent = res.referenceId
          ? `Reference ${res.referenceId}: ${res.message}`
          : res.message;
      }

      if (res.ok) {
        dmcaForm.reset();
      }
    } catch {
      if (dmcaFeedback) {
        dmcaFeedback.hidden = false;
        dmcaFeedback.className =
          'p-3 rounded-lg text-body-md bg-light-error-container text-light-on-error-container';
        dmcaFeedback.textContent = 'Could not submit DMCA notice right now. Please try again.';
      }
    }
  });

  // Hydrate initial signed manifest from /api/extract on load
  void runExtraction(SHOWCASE_PINS.video.sampleUrl);
}
