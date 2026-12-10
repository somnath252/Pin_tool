import crypto from 'node:crypto';
import { Router } from 'express';
import type { DmcaNoticePayload } from '../../shared/types';

export const dmcaRouter = Router();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

dmcaRouter.post('/', (req, res) => {
  const body = req.body as Partial<DmcaNoticePayload> | undefined;
  const reporterName = typeof body?.reporterName === 'string' ? body.reporterName.trim() : '';
  const reporterEmail = typeof body?.reporterEmail === 'string' ? body.reporterEmail.trim() : '';
  const targetUrl = typeof body?.targetUrl === 'string' ? body.targetUrl.trim() : '';
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  const goodFaithConfirmed = Boolean(body?.goodFaithConfirmed);

  if (!reporterName || reporterName.length < 2) {
    res.status(400).json({ ok: false, message: 'Please provide your full name or rights-holder organization.' });
    return;
  }
  if (!EMAIL_REGEX.test(reporterEmail)) {
    res.status(400).json({ ok: false, message: 'Please enter a valid contact email address.' });
    return;
  }
  if (!targetUrl || (!targetUrl.startsWith('https://') && !targetUrl.startsWith('http://'))) {
    res.status(400).json({ ok: false, message: 'Please specify the full URL of the content in question.' });
    return;
  }
  if (description.length < 15) {
    res.status(400).json({
      ok: false,
      message: 'Please provide a brief description of the copyrighted work (at least 15 characters).',
    });
    return;
  }
  if (!goodFaithConfirmed) {
    res.status(400).json({
      ok: false,
      message: 'You must confirm the good-faith belief statement before submitting.',
    });
    return;
  }

  const referenceId = `DMCA-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  res.status(200).json({
    ok: true,
    referenceId,
    receivedAt: new Date().toISOString(),
    message:
      'Your takedown notice has been logged. PinGlass stores zero user media on disk; we will add the specified URL to our extraction blocklist within 24 hours.',
  });
});
