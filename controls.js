export function saveControls() {
  const labels = new Set()
  const buttons = 'button, [role="button"], jp-button, input[type=button], input[type=submit]'
  let draftButton = false
  for (const element of document.querySelectorAll(buttons + ', output, [role="status"], [aria-live="polite"]')) {
    if (!element.getClientRects().length || getComputedStyle(element).visibility !== 'visible' ||
        element.checkVisibility?.({ opacityProperty: true }) === false) continue
    const label = (element.getAttribute('aria-label') || (element instanceof HTMLInputElement ? element.value : element.innerText) || '')
      .trim().replace(/\s+/g, ' ').toLowerCase()
    labels.add(label)
    if (label === 'save draft' && element.matches(buttons) && !element.matches(':disabled, [aria-disabled="true"]')) draftButton = true
  }
  return {
    saved: labels.has('saved') || labels.has('all changes saved') || labels.has('draft saved'),
    saveDraft: labels.has('save draft'),
    draftButton,
    confirm: labels.has('done') && labels.has('cancel'),
    checkpoint: [...labels].some(label => label.startsWith('save and create checkpoint')),
  }
}

export function recordSaveClue(result, before, after) {
  if (after.some((state, i) => !before[i].saved && state.saved)) result.saveClue = 'newConfirmation'
  else if (after.some((state, i) => before[i].saved && state.saveDraft && !state.saved)) result.saveClue = 'saveRequested'
  else if (after.some(state => state.draftButton)) result.saveClue = 'draftButton'
  else if (after.some(state => state.confirm)) result.saveClue = 'confirmationButtons'
  else if (after.some(state => state.checkpoint)) result.saveClue = 'checkpoint'
}
