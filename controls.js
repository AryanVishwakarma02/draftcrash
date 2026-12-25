export function saveControls() {
  const labels = new Set()
  for (const element of document.querySelectorAll('button, [role="button"], jp-button, output, [role="status"], [aria-live="polite"]')) {
    if (!element.getClientRects().length || getComputedStyle(element).visibility !== 'visible') continue
    const label = element.getAttribute('aria-label') || element.innerText || ''
    labels.add(label.trim().toLowerCase())
  }
  return {
    saved: labels.has('saved') || labels.has('all changes saved') || labels.has('draft saved'),
    saveDraft: labels.has('save draft'),
    confirm: labels.has('done') && labels.has('cancel'),
    checkpoint: [...labels].some(label => label.startsWith('save and create checkpoint')),
  }
}

export function recordSaveClue(result, before, after) {
  if (result.name !== 'offlineEdit' && !before.saved && after.saved) result.saveClue = 'newConfirmation'
  else if (before.saved && after.saveDraft && !after.saved) result.saveClue = 'saveRequested'
  else if (after.confirm) result.saveClue = 'confirmationButtons'
  else if (after.checkpoint) result.saveClue = 'checkpoint'
}
