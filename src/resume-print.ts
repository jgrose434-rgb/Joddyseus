// resume-print.ts: builds the clean print page and the blocks the dark viewer reuses.
// Every string comes from src/resume-data.ts.

import { resume } from "./resume-data.ts";

const escapeHtml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Work history rows for the dark viewer (/resume). */
export function renderWorkRows(): string {
  return resume.jobs
    .map(
      (job) => `              <div class="job-row">
                <div class="when">${escapeHtml(job.when)}</div>
                <div>
                  <h4>${escapeHtml(job.title)}</h4>
                  <p class="where">${escapeHtml(job.where)}</p>
                  <ul>${job.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>
                </div>
              </div>`,
    )
    .join("\n");
}

/** Summary paragraph for the dark viewer (/resume). */
export function renderSummary(): string {
  return `<p class="lead">${escapeHtml(resume.summary)}</p>`;
}

/** Skills checklist for the dark viewer sidebar. */
export function renderSkills(): string {
  return resume.skills
    .map((skill) => `<li><span class="dot-ok"></span><span>${escapeHtml(skill)}</span></li>`)
    .join("\n                ");
}

/** Training and ticket lines for the dark viewer sidebar. */
export function renderTraining(): string {
  return resume.training
    .map(
      (item) =>
        `<li><span class="dot-ok"></span><span><b>${escapeHtml(item.label)}</b> — ${escapeHtml(item.value)}</span></li>`,
    )
    .join("\n                ");
}

const styles = `
      /* One page, black on white, no images and no decoration. Made for ATS and print. */
      @page { size: letter; margin: 13mm 14mm; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: #fff;
        color: #111;
        font-family: "Helvetica Neue", Arial, sans-serif;
        font-size: 10.4pt;
        line-height: 1.45;
      }
      .bar {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        padding: 10px 18px;
        border-bottom: 1px solid #ddd;
        font-size: 12px;
        background: #fafafa;
      }
      .bar a { color: #111; }
      .bar button {
        font: inherit;
        padding: 7px 14px;
        border: 1px solid #111;
        background: #111;
        color: #fff;
        border-radius: 6px;
        cursor: pointer;
      }
      .sheet { max-width: 190mm; margin: 14px auto 40px; padding: 0 6mm; }
      h1 { font-size: 24pt; margin: 0 0 2px; letter-spacing: -0.02em; }
      .role { font-size: 11pt; color: #333; margin: 0 0 8px; }
      .contact { font-size: 9.6pt; color: #222; display: flex; flex-wrap: wrap; gap: 4px 14px; border-bottom: 1.5px solid #111; padding-bottom: 8px; margin-bottom: 14px; }
      h2 { font-size: 8.6pt; letter-spacing: 0.13em; text-transform: uppercase; margin: 14px 0 6px; border-bottom: 1px solid #ccc; padding-bottom: 3px; }
      p.summary { margin: 0; color: #222; }
      .job { margin-bottom: 10px; page-break-inside: avoid; }
      .job-head { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; }
      .job h3 { font-size: 11pt; margin: 0; }
      .job .when { font-size: 9pt; color: #444; white-space: nowrap; }
      .job .where { font-size: 9.6pt; color: #333; }
      .job ul { margin: 3px 0 0; padding-left: 15px; }
      .job li { margin-bottom: 1.5px; }
      .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
      .list { margin: 0; padding: 0; list-style: none; font-size: 9.8pt; }
      .list li { padding: 2.5px 0; border-bottom: 1px solid #eee; }
      .list b { font-weight: 600; }
      .plain { margin: 0; padding-left: 15px; font-size: 9.8pt; }
      .note { font-size: 8.8pt; color: #444; }
      @media (max-width: 600px) {
        .bar { padding: 8px 12px; gap: 8px; flex-wrap: wrap; }
        .bar-label { display: none; }
        .bar button { padding: 6px 10px; }
        .sheet { padding: 0 12px; }
        h1 { font-size: 21pt; }
        .cols { grid-template-columns: 1fr; gap: 0; }
      }
      @media print {
        .bar { display: none; }
        body { font-size: 10pt; }
        .sheet { margin: 0; padding: 0; max-width: none; }
        a { color: #111; text-decoration: none; }
      }`;

export function renderResumePrint(): string {
  const jobs = resume.jobs
    .map(
      (job) => `
      <div class="job">
        <div class="job-head">
          <h3>${escapeHtml(job.title)}</h3>
          <span class="when">${escapeHtml(job.when)}</span>
        </div>
        <div class="where">${escapeHtml(job.where)}</div>
        <ul>
${job.bullets.map((b) => `          <li>${escapeHtml(b)}</li>`).join("\n")}
        </ul>
      </div>`,
    )
    .join("\n");

  const skills = resume.skills.map((skill) => `            <li>${escapeHtml(skill)}</li>`).join("\n");

  const details = resume.details
    .map((item) => `            <li><b>${escapeHtml(item.label)}</b> — ${escapeHtml(item.value)}</li>`)
    .join("\n");

  const training = resume.training
    .map((item) => `            <li>${escapeHtml(item.label)} — ${escapeHtml(item.value)}</li>`)
    .join("\n");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Resume (print) — ${escapeHtml(resume.name)}</title>
    <meta name="robots" content="noindex" />
    <style>${styles}
    </style>
  </head>
  <body>
    <div class="bar">
      <span class="bar-label">Clean copy for printing and applicant systems</span>
      <span>
        <a href="/resume">Back to the site</a>
        &nbsp;·&nbsp;
        <a href="/resume.pdf" download="Jorden-Grose-Resume.pdf">Download PDF</a>
        &nbsp;·&nbsp;
        <button type="button" onclick="window.print()">Print</button>
      </span>
    </div>

    <main class="sheet">
      <h1>${escapeHtml(resume.name)}</h1>
      <p class="role">${escapeHtml(resume.roleLine)}</p>
      <div class="contact">
${resume.contact.map((line) => `        <span>${escapeHtml(line)}</span>`).join("\n")}
      </div>

      <h2>Summary</h2>
      <p class="summary">${escapeHtml(resume.summary)}</p>

      <h2>Experience</h2>
${jobs}

      <div class="cols">
        <div>
          <h2>Skills</h2>
          <ul class="list">
${skills}
          </ul>
        </div>
        <div>
          <h2>Details</h2>
          <ul class="list">
${details}
          </ul>

          <h2>Training and tickets</h2>
          <ul class="plain">
${training}
          </ul>
        </div>
      </div>

      <p class="note" style="margin-top: 12px">${escapeHtml(resume.note)}</p>
    </main>
  </body>
</html>
`;
}
