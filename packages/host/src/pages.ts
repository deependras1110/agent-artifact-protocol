import type { LoosenedAccess } from "@aap/interface";

// The host's own pages. Everything that comes from people or artifacts is escaped.
const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title: string, body: string, attributes = "") => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${escape(title)}</title>
<link rel="stylesheet" href="/static/host.css">
<body ${attributes}>
${body}
</body>
</html>`;

export const messagePage = (title: string, text: string, signIn?: string) =>
  page(title, `<main><h1>${escape(title)}</h1><p>${escape(text)}</p>${signIn ? `<p><a class="button" href="${escape(signIn)}">Sign in</a></p>` : `<p><a href="/">Home</a></p>`}</main>`);

export const homePage = (me: string, artifacts: { artifact: string; name: string; role: string }[]) =>
  page("Your artifacts", `<main>
<h1>Your artifacts</h1>
<ul class="list">${artifacts.map((a) => `<li><a href="/a/${escape(a.artifact)}">${escape(a.name)}</a> <small>${escape(a.role)}</small></li>`).join("") || "<li>None yet.</li>"}</ul>
<h2>Install an artifact</h2>
<p>Choose a folder that has an <code>aap.json</code> file. Only you can open it until you share it.</p>
<p><label>Folder <input type="file" id="folder" webkitdirectory></label></p>
<p id="status" role="status"></p>
<h2>Your user ID</h2>
<p>Give this to someone who wants to share an artifact with you: <code id="me">${escape(me)}</code></p>
<form method="post" action="/sign-out"><button>Sign out</button></form>
</main>
<script type="module" src="/static/home.js"></script>`);

const GROUPS = { viewer: "Everyone who can open it", contributor: "Contributors", owner: "You, the owner", author: "The person who wrote a record" };
const ACTIONS = { read: "read", create: "add", update: "change", delete: "delete" };

export const approvePage = (o: { artifact: string; id: string; name: string; changes: LoosenedAccess[] }) =>
  page(`Approve a change to ${o.name}`, `<main>
<h1>Approve a change to ${escape(o.name)}?</h1>
<p>A new version is ready. It lets more people do these things, also with what is already stored:</p>
<ul>${o.changes.flatMap((c) => c.groups.map((g) => `<li>${GROUPS[g]} can ${ACTIONS[c.action]} records in <strong>${escape(c.collection)}</strong></li>`)).join("")}</ul>
<p>Approve this only if you asked for it. If you don't, the artifact stays as it is.</p>
<form method="post" action="/approve/${escape(o.artifact)}"><input type="hidden" name="id" value="${escape(o.id)}">
<button name="answer" value="no">Don't change it</button> <button name="answer" value="yes" class="danger">Approve and update</button></form>
</main>`);

export const artifactPage = (o: { name: string; role: string; artifact: string; token: string; entry: string; signedIn: boolean }) =>
  page(o.name, `<header>
<a href="/">Home</a> <strong>${escape(o.name)}</strong> <small>${escape(o.signedIn ? o.role : "not signed in")}</small>
${o.signedIn ? "" : `<a href="/sign-in?next=/a/${escape(o.artifact)}">Sign in</a>`}
${o.signedIn ? `<button id="export-mine">Export what I wrote</button>` : ""}
${o.role === "owner" ? `<button id="manage" aria-expanded="false" aria-controls="panel">Share and manage</button>` : ""}
<span id="status" role="status"></span>
</header>
${o.role !== "owner" ? "" : `<section id="panel" hidden>
<h2>Who can open this</h2>
<ul id="members" class="list"></ul>
<form id="grant"><label>User ID <input name="user" required></label>
<label>Role <select name="role"><option value="viewer">Viewer</option><option value="contributor">Contributor</option></select></label> <button>Share</button></form>
<p><label><input type="checkbox" id="public"> Public: anyone with the link can read this without signing in</label></p>
<h2>Manage</h2>
<p><label>Update the code from a folder <input type="file" id="folder" webkitdirectory></label></p>
<p><button id="export-all">Export everything</button> <button id="delete" class="danger">Delete</button></p>
</section>`}
<dialog id="ask"><p></p><ul></ul><form method="dialog"><button value="no">Cancel</button> <button value="yes" class="danger">Continue</button></form></dialog>
<iframe title="${escape(o.name)}" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer"></iframe>
<script type="module" src="/static/artifact.js"></script>`,
  `class="open" data-token="${escape(o.token)}" data-artifact="${escape(o.artifact)}" data-entry="${escape(o.entry)}"`);
