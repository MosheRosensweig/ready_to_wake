/*
 * Shared configuration source for Ready to Wake.
 *
 * When deploying to GitHub Pages for permanent remote sync across devices:
 *   1. Set up the Google Sheet and deploy google-apps-script/Code.gs as a Web App.
 *   2. Paste the Web App URL (.../exec) into endpointUrl below.
 *   3. Commit and push to GitHub Pages.
 *
 * Leave endpointUrl empty to run in Local Mode (settings sync between tabs on
 * the same browser) or configure an endpoint directly inside Admin Mode.
 *
 * NEVER put private API keys, OAuth secrets, or service-account credentials here.
 */
window.RTW_CONFIG_SOURCE = {
  // Connected Google Sheet:
  // https://docs.google.com/spreadsheets/d/1-sypfM_BjtJvTaTqIOH0hF3fJqsnIreUL4SlbbTePfQ/edit
  sheetId: '1-sypfM_BjtJvTaTqIOH0hF3fJqsnIreUL4SlbbTePfQ',
  endpointUrl: 'https://script.google.com/macros/s/AKfycbzyC3oLLIycXJyzf83XzLQcprGK4IWrd5v3BxND_lCV8SPEeNnLpZLDqBzn3niLoAdRVA/exec',
  readOnlyUrl: '',
  // Check for remote changes every 5 seconds (fast sync without overloading Apps Script or older phones).
  pollIntervalMs: 5000
};
