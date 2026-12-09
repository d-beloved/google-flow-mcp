import { logger } from '../utils/logger.js';
import { getPage } from '../browser/connect.js';
import { jobQueue } from '../queue/job-queue.js';
import { FlowError, ErrorCodes } from '../utils/errors.js';
import { takeScreenshot } from '../utils/screenshots.js';
import { configureGenerationUI, typeLikeHuman } from '../browser/safe-actions.js';
import { saveMetadata } from '../utils/file-manager.js';
import { listMedia, waitForNewMedia, downloadMedia, clearPromptIngredients, addMediaToPrompt } from '../browser/media.js';
import { scrollGridToTop, animateFromTileVerified, readStartSlot } from '../browser/media.js';
import { ensureProjectInContext } from '../navigation/project-navigator.js';
import { insertMentionReferences } from '../navigation/mentions.js';
import { get } from '../utils/config.js';

const SHORTCUTS = {
  quality: 'Veo 3.1 - Quality', premium: 'Veo 3.1 - Quality',
  fast: 'Veo 3.1 - Fast', speed: 'Veo 3.1 - Fast',
  lite: 'Veo 3.1 - Lite', test: 'Veo 3.1 - Lite',
  flash: 'Omni 1.2 Flash', simple: 'Omni 1.2 Flash', 'Omni Flash': 'Omni 1.2 Flash', 'Omni 1.1 Flash': 'Omni 1.2 Flash',
};

function selectVideoModel(requested) {
  const available = get('videoModels', {});
  if (!requested || requested === 'auto') return 'Veo 3.1 - Fast';
  const name = SHORTCUTS[requested] || requested;
  return available[name] ? name : null;
}

export async function handleGenerateVideo(args) {
  const autoConfirm = args.auto_confirm === true;
  const job = jobQueue.createJob('video_generation', {
    prompt: args.prompt, model: args.model || 'auto', ratio: args.ratio || '16:9',
    duration: args.duration, quantity: args.quantity || 1, auto_confirm: autoConfirm,
    ingredients: args.ingredients, project_name: args.project_name, campaign: args.campaign,
  });

  try {
    jobQueue.startJob(job.id);
    const page = getPage();

    await ensureProjectInContext(page, {
      name: args.project_name, campaign: args.campaign,
      project_id: args.project_id, forceNew: args.new_project === true,
    });

    const model = selectVideoModel(args.model);
    if (!model) {
      const available = Object.keys(get('videoModels', {}));
      throw new FlowError(ErrorCodes.MODEL_NOT_AVAILABLE,
        `Video model "${args.model}" not available. Available: ${available.join(', ')}`,
        { requested: args.model, available });
    }

    const ratio = args.ratio || '16:9';
    if (!get('videoRatios', ['16:9', '9:16']).includes(ratio)) {
      throw new FlowError(ErrorCodes.RATIO_NOT_AVAILABLE, `Ratio ${ratio} not available for video (16:9 or 9:16).`);
    }
    // Only enforce duration/resolution when asked; otherwise keep the model's own setting.
    const duration = args.duration ? (String(args.duration).endsWith('s') ? String(args.duration) : `${args.duration}s`) : null;
    if (duration && !get('durations', ['4s', '6s', '8s', '10s']).includes(duration)) {
      throw new FlowError(ErrorCodes.INVALID_PARAMS, `Duration ${duration} not available (4s, 6s, 8s, 10s).`);
    }
    const qty = Math.min(Math.max(args.quantity || 1, 1), 4);

    // Image-to-video: start from an existing still (tile menu → Animate → Frames).
    let startFrame = null;
    if (args.start_frame) {
      const sf = args.start_frame;
      const isId = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(sf);
      startFrame = await animateFromTileVerified(page, isId ? { id: sf } : { title: sf });
      logger.info('Start frame set via Animate', { start_frame: sf, title: startFrame.title, check: startFrame.start_slot_check });
    }

    const config = await configureGenerationUI({
      mode: 'Video', ratio, model, duration, quantity: qty,
      videoInput: args.start_frame ? 'Frames' : (args.video_input || 'Ingredients'),
      resolution: args.resolution || null,
    });

    const promptInput = page.locator('[role="textbox"][aria-label="What do you want to create?"]').first();
    if (!(await promptInput.isVisible({ timeout: 10000 }).catch(() => false))) {
      await takeScreenshot(page, 'no-prompt-input-video');
      throw new FlowError(ErrorCodes.UNKNOWN_UI_CHANGE, 'Could not find the prompt box ("What do you want to create?").');
    }
    // References persist in the ingredient bar after the text is cleared; drop them
    // so one prompt's references never leak into the next.
    if (args.keep_ingredients !== true) await clearPromptIngredients(page);
    await promptInput.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await typeLikeHuman(page.keyboard, args.prompt);

    // Media ids (uuid or "thumb:...") in ingredients are attached via the tile menu.
    const isMediaId = s => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) || /^thumb:/.test(s);
    const mediaIdIngredients = (Array.isArray(args.ingredients) ? args.ingredients : []).filter(isMediaId);
    const mentionNames = [
      ...(Array.isArray(args.ingredients) ? args.ingredients.filter(s => !isMediaId(s)) : []),
      ...(args.use_character ? [args.use_character] : []),
      ...(args.use_scene ? [args.use_scene] : []),
    ];
    let mentionResults = { inserted: [], failed: [] };
    if (mentionNames.length) mentionResults = await insertMentionReferences(page, promptInput, mentionNames);

    const refsAttached = [];
    const refsFailed = [];
    const referenceMedia = [
      ...(Array.isArray(args.reference_media) ? args.reference_media : []),
      ...mediaIdIngredients,
    ];
    for (const ref of referenceMedia) {
      ((await addMediaToPrompt(page, ref)) ? refsAttached : refsFailed).push(ref);
    }
    if (refsFailed.length) logger.warn('Some reference_media could not be attached', { refsFailed });

    const base = {
      type: 'video', account: get('expectedAccount'), model_used: model, ratio,
      duration: duration || ((config.chipText.match(/\b(\d+s)\b/) || [])[1] ?? null),
      quantity: qty, chip: config.chipText, prompt: args.prompt,
      credit_cost: config.creditCost?.credits ?? null, credit_cost_text: config.creditCost?.text ?? null,
      ingredients_inserted: mentionResults.inserted, ingredients_failed: mentionResults.failed,
      reference_media_attached: refsAttached, reference_media_failed: refsFailed,
      start_frame: startFrame ? { id: startFrame.id, title: startFrame.title } : null,
    };

    if (!autoConfirm) {
      const screenshot = await takeScreenshot(page, 'video-ready-for-confirmation');
      const result = { ...base, status: 'ready_for_confirmation', screenshot, jobId: job.id,
        message: '✅ Video set up. No credits consumed. Call again with auto_confirm=true to generate (uses credits).' };
      jobQueue.completeJob(job.id, result);
      return result;
    }

    const generateBtn = page.locator('button[aria-label="Start generation"]').first();
    if (!(await generateBtn.isEnabled({ timeout: 5000 }).catch(() => false))) {
      await takeScreenshot(page, 'video-generate-disabled');
      throw new FlowError(ErrorCodes.GENERATION_BUTTON_DISABLED, 'Generate button is disabled.');
    }
    await scrollGridToTop(page);
    const beforeIds = await listMedia(page); // tiles at the top before Generate
    // A tile's hover card (cdk overlay with ".metadata-row") can sit over the
    // Generate button after we scroll the grid. Park the mouse and wait for it to go.
    await page.mouse.move(8, 8).catch(() => {});
    const hoverCard = page.locator('.cdk-overlay-container .metadata-row').first();
    if (!(await hoverCard.waitFor({ state: 'hidden', timeout: 2500 }).then(() => true).catch(() => false))) {
      // The ingredient details card stays open until dismissed; Escape closes it.
      logger.warn('Ingredient details card is open over Generate; pressing Escape');
      await page.keyboard.press('Escape').catch(() => {});
      await hoverCard.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
      const promptText = await page.locator('[role=textbox][aria-label="What do you want to create?"]').first()
        .innerText().catch(() => '');
      if (!promptText.trim()) throw new FlowError(ErrorCodes.UNKNOWN_UI_CHANGE, 'Escape cleared the prompt; not generating.');
    }
    if (startFrame) {
      // Last look right before spending credits: settings changes must not have swapped the slot.
      const { startSlotMatches } = await import('../browser/media.js');
      const slot = await readStartSlot(page);
      const ok = startSlotMatches(slot, startFrame);
      logger.info('Start slot before Generate', { ok, slotMediaId: slot.mediaId, slotSrc: (slot.src || '').slice(0, 120) });
      if (ok === false) throw new FlowError(ErrorCodes.UNKNOWN_UI_CHANGE, 'Start slot changed before Generate; not generating.', { slot });
    }
    if (args.dry_run === true) {
      const slot = await readStartSlot(page);
      jobQueue.completeJob?.(job.id, { dry_run: true });
      return { status: 'dry_run', start_frame: startFrame ? { id: startFrame.id, title: startFrame.title, check: startFrame.start_slot_check, src: (startFrame.src || '').slice(0, 200) } : null, start_slot: { ...slot, src: (slot.src || '').slice(0, 200) }, message: 'Stopped before Generate; no credits used.' };
    }
    logger.info('⚠️ Clicking Generate for VIDEO — credits will be consumed', { model, duration, qty });
    // If an overlay still covers the button, click it through the DOM instead.
    await generateBtn.click({ timeout: 5000 }).catch(async (e) => {
      if (!/intercepts pointer events|Timeout/.test(e.message)) throw e;
      logger.warn('Generate button covered by an overlay; clicking via DOM');
      await generateBtn.evaluate(b => b.click());
    });

    const acceptBtn = page.getByRole('button', { name: /^(Accept|Approve)$/ }).first();
    if (await acceptBtn.isVisible({ timeout: 5000 }).catch(() => false)) await acceptBtn.click();

    const media = await waitForNewMedia(page, beforeIds, {
      exclude: Array.isArray(args.exclude_ids) ? args.exclude_ids : [],
      count: qty, type: 'video', timeoutMs: get('videoGenerationTimeoutMs', 600000),
    });

    const downloads = [];
    const downloadErrors = [];
    if (args.download && String(args.download).toLowerCase() !== 'none') {
      for (const m of media) {
        try { downloads.push(await downloadMedia(page, m.id, { size: args.download, type: 'video' })); }
        catch (e) { downloadErrors.push({ mediaId: m.id, error: e.message }); }
      }
    }

    const result = { ...base, status: 'success', credits_consumed: true, project_url: page.url(),
      media_ids: media.map(m => m.id), titles: media.map(m => m.title), downloads, download_errors: downloadErrors,
      message: `${media.length} video(s) generated` + (downloads.length ? `; downloaded to ${downloads.map(d => d.path).join(', ')}` : '') + '.' };
    saveMetadata(job.id, { ...result, jobId: job.id });
    jobQueue.completeJob(job.id, result);
    return result;
  } catch (err) {
    await takeScreenshot(getPage(), 'generate-video-error');
    jobQueue.failJob(job.id, err);
    throw err;
  }
}
