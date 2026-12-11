// =====================================================
// Coursemates
// Everything is saved in this browser only (localStorage).
// =====================================================

// ---------- Reset ----------
// Open the site with #reset on the end of the address (for example
// index.html#reset) to erase everything saved in this browser:
// accounts, sessions, messages. The code is not touched.
if (location.hash === '#reset') {
  try {
    Object.keys(localStorage)
      .filter(function (key) { return key.indexOf('cm_') === 0; })
      .forEach(function (key) { localStorage.removeItem(key); });
  } catch (err) { /* nothing to clear */ }
  history.replaceState(null, '', location.pathname + location.search);
}

// ---------- 0. Settings ----------
// Phone notification when someone new signs up:
//  1. Install the free "ntfy" app and subscribe to a topic with a long, random name.
//  2. Type that same name between the quotes below.
// Only the role ("student" or "graduate") is sent. No names or emails.
const NOTIFY_TOPIC = '';

// ---------- 1. Helpers ----------
const KEYS = {
  sessions: 'cm_sessions',
  joined: 'cm_joined',
  comments: 'cm_comments',
  chat: 'cm_chat',
  accounts: 'cm_accounts',
  user: 'cm_user',
  theme: 'cm_theme'
};

function $(id) { return document.getElementById(id); }

function load(key, fallback) {
  try {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) : fallback;
  } catch (err) {
    return fallback;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error('Could not save:', err);
  }
}

// Stops user text from being run as HTML (also inside quotes)
function esc(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Trims and removes double spaces
function norm(text) { return text.trim().replace(/\s+/g, ' '); }

// True if the search box is empty or the text contains what was typed
function matches(text, query) {
  return !query || text.toLowerCase().includes(query.trim().toLowerCase());
}

// Only allow normal web links
function isSafeLink(url) { return /^https?:\/\//i.test(url || ''); }

// Turns text into letters that are safe inside a web address, and back
function toCode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach(function (b) { binary += String.fromCharCode(b); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromCode(code) {
  let b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bytes = Uint8Array.from(atob(b64), function (c) { return c.charCodeAt(0); });
  return new TextDecoder().decode(bytes);
}

// Counts what people do, if Google Analytics is switched on in index.html.
// Only the action name is sent, never names, emails or messages.
function track(name) {
  try {
    if (typeof window.gtag === 'function') window.gtag('event', name);
  } catch (err) { /* tracking must never break the site */ }
}

// ---------- 2. State ----------
let accounts = load(KEYS.accounts, {});   // { email: { name, email, role, ...graduate details } }
let user = load(KEYS.user, null);

// Someone signed in before sign up existed: give them an account
if (user && !accounts[user.email]) {
  accounts[user.email] = user;
  save(KEYS.accounts, accounts);
}

// Each account keeps its own list of joined sessions
function joinedKey() { return KEYS.joined + '_' + (user ? user.email : 'guest'); }

let sessions = load(KEYS.sessions, []);   // starts empty
let joined = load(joinedKey(), {});       // { sessionId: timeJoined }
let comments = load(KEYS.comments, {});   // { 'sess:ID': [messages] }
let chatMessages = load(KEYS.chat, []);   // the chat on the left
let openThreads = {};                     // which session chat boxes are open
let replyTarget = null;                   // the chat message you are replying to
let pendingShared = readSharedFromLink(); // a session someone sent us
let confirmKey = null;                    // button waiting for a second tap
let confirmTimer;

// Does this session belong to the signed-in person?
function isHost(s) { return !!user && s.hostEmail === user.email; }

// Graduates who gave their course details when they signed up
function graduateEntries() {
  return Object.values(accounts).filter(function (a) {
    return a.role === 'graduate' && a.field && a.level && a.course;
  });
}

// ---------- 3. Session status ----------
function durationText(minutes) {
  if (!minutes) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return (h ? h + (h === 1 ? ' hour' : ' hours') : '') + (h && m ? ' ' : '') + (m ? m + ' minutes' : '');
}

// Only known when a session started "now" and has a set length
function endTime(s) { return s.live && s.duration ? s.id + s.duration * 60000 : 0; }

// Ended by the host, or its time ran out
function isEnded(s) { return !!s.ended || (endTime(s) > 0 && Date.now() > endTime(s)); }

function isLive(s) { return !!s.live && !isEnded(s); }

// ---------- 4. Shared links ----------
// A shared link carries the session details inside it, so it works
// for the receiver even though there is no server yet.
function shareLink(s) {
  const slim = {
    i: s.id, c: s.course, f: s.field, l: s.level, w: s.when,
    p: s.loc, h: s.host, o: s.online ? 1 : 0, k: s.link || '',
    d: (s.desc || '').slice(0, 200), v: s.live ? 1 : 0,
    u: s.duration || 0, e: isEnded(s) ? 1 : 0
  };
  return location.href.split('#')[0] + '#s=' + toCode(JSON.stringify(slim));
}

function readSharedFromLink() {
  const match = location.hash.match(/^#s=([A-Za-z0-9_-]+)$/);
  if (!match) return null;

  try {
    const x = JSON.parse(fromCode(match[1]));
    const text = function (value, max) { return String(value || '').slice(0, max); };
    const id = Number(x.i);
    if (!id || !x.c || !x.f) return null;

    const fresh = Date.now() - id < 6 * 60 * 60 * 1000;  // "happening now" lasts 6 hours
    const link = String(x.k || '');
    const online = x.o === 1 && isSafeLink(link) && link.length <= 300;
    const duration = [30, 60, 90, 120, 180, 240].includes(Number(x.u)) ? Number(x.u) : 0;

    return {
      id: id,
      course: text(x.c, 40).toUpperCase(),
      field: text(x.f, 60),
      level: ['100', '200', '300', '400'].includes(String(x.l)) ? String(x.l) : '100',
      when: x.w === 'Now' && !fresh ? 'Check with the host' : text(x.w, 60),
      online: online,
      link: online ? link : '',
      loc: online ? 'Online' : text(x.p, 80),
      host: text(x.h, 60),
      desc: text(x.d, 200),
      live: !!x.v && fresh,
      duration: duration,
      ended: x.e === 1,
      count: 1,
      hostEmail: ''
    };
  } catch (err) {
    return null;
  }
}

function clearSharedLink() {
  pendingShared = null;
  history.replaceState(null, '', location.pathname + location.search);
}

// ---------- 5. Rendering ----------

function meetingLink(s) {
  if (!s.online || !isSafeLink(s.link)) return '';
  return `<a class="act joinlink" href="${esc(s.link)}" target="_blank" rel="noopener noreferrer">Open meeting link</a>`;
}

const SHARE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg>';

// The lines of detail under a session's name
function sessionMeta(s) {
  const bits = [esc(s.loc), esc(s.when)];
  if (s.duration) bits.push(esc(durationText(s.duration)));
  bits.push('Hosted by ' + esc(s.host));
  return `${esc(s.field)} · Level ${esc(s.level)}<br>${s.desc ? esc(s.desc) + '<br>' : ''}${bits.join(' · ')}`;
}

// Small labels: Ended, Happening now, Ends about 7:30 PM, Online
function statusTags(s) {
  let html = '';
  if (isEnded(s)) {
    html += '<span class="tag ended">Ended</span>';
  } else if (isLive(s)) {
    html += '<span class="tag live">Happening now</span>';
    if (endTime(s)) {
      const time = new Date(endTime(s)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      html += `<span class="tag">Ends about ${esc(time)}</span>`;
    }
  }
  if (s.online) html += '<span class="tag intl">Online</span>';
  return html;
}

// Button that needs two taps (so nothing is done by accident)
function twoTapButton(key, dataName, id, label, sureLabel, style) {
  const sure = confirmKey === key;
  return `<button class="act ${style} ${sure ? 'confirm' : ''}" ${dataName}="${id}">${sure ? sureLabel : label}</button>`;
}

// Chat under a session
function threadHtml(key, canPost, hint, closedNote) {
  if (!openThreads[key]) return '';

  const list = comments[key] || [];
  const items = list.map(function (c) {
    const mine = !!user && c.email === user.email;
    const when = new Date(c.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const sure = confirmKey === 'cmt:' + c.id;
    const del = mine
      ? `<button class="link-del ${sure ? 'confirm' : ''}" data-delcmt="${key}|${c.id}">${sure ? 'Tap again to delete' : 'Delete'}</button>`
      : '';
    return `<div class="cmt"><p class="cmt-head"><b>${esc(c.name)}</b><span>${esc(when)}</span>${del}</p><p class="cmt-text">${esc(c.text)}</p></div>`;
  }).join('');

  const form = canPost
    ? `<form data-comment="${key}"><input maxlength="500" placeholder="${esc(hint)}" required aria-label="Write a message"><button class="act">Send</button></form>`
    : `<p class="note">${esc(closedNote)}</p>`;

  return `<div class="thread">${items || '<p class="note">No messages yet. Start the conversation.</p>'}${form}<p class="note">Prototype: messages stay on this device. You can delete your own messages any time.</p></div>`;
}

// The row under each session: link, Chat, Share, and host controls
function actions(s) {
  const key = 'sess:' + s.id;
  const ended = isEnded(s);
  const count = (comments[key] || []).length;

  let hostRow = '';
  if (isHost(s)) {
    hostRow = '<div class="owner-actions">'
      + (ended ? '' : twoTapButton('end:' + s.id, 'data-end', s.id, 'End session', 'Tap again to end', 'warn'))
      + twoTapButton('rm:' + s.id, 'data-remove', s.id, 'Delete session', 'Tap again to delete', 'danger')
      + '</div>';
  }

  return `<div class="actions">${ended ? '' : meetingLink(s)}`
    + `<button class="act ghost" data-thread="${key}">Chat (${count})</button>`
    + `<button class="act ghost share" data-share="${s.id}" aria-label="Share this session">${SHARE_ICON}Share</button></div>`
    + `<div class="sharebox"></div>`
    + threadHtml(key, !ended, 'Write a message to everyone in this session', 'This session has ended, so the chat is read-only.')
    + hostRow;
}

function renderSessions() {
  const course = $('fCourse').value;
  const area = $('fLoc').value;

  function rank(s) { return isEnded(s) ? 2 : (isLive(s) ? 0 : 1); }   // live first, ended last

  const list = sessions
    .filter(function (s) { return matches(s.course, course) && (s.online || matches(s.loc, area)); })
    .sort(function (a, b) { return rank(a) - rank(b); });

  if (list.length === 0) {
    $('sessionList').innerHTML = `<div class="empty">${sessions.length ? 'No sessions match your search.' : 'No sessions yet. Be the first to host one for your course.'}</div>`;
    return;
  }

  $('sessionList').innerHTML = list.map(function (s) {
    const mine = isHost(s);
    const isJoined = !!joined[s.id];
    const canJoin = !mine && !isEnded(s);
    return `
      <div class="box ${isEnded(s) ? 'is-ended' : ''}">
        <div class="top">
          <div>
            <h3>${esc(s.course)}</h3>
            <p class="meta">${sessionMeta(s)}</p>
            <div class="tags">
              ${statusTags(s)}
              ${mine ? '<span class="tag live">You are hosting</span>' : ''}
              <span class="tag">${s.count + (isJoined ? 1 : 0)} joined</span>
            </div>
          </div>
          ${canJoin ? `<button class="act ${isJoined ? 'on' : ''}" data-join="${s.id}">${isJoined ? 'Joined' : 'Join'}</button>` : ''}
        </div>
        ${actions(s)}
      </div>`;
  }).join('');
}

// Sessions the signed-in person joined or is hosting
function renderMine() {
  const list = sessions
    .filter(function (s) { return joined[s.id] || isHost(s); })
    .sort(function (a, b) { return (joined[b.id] || b.id) - (joined[a.id] || a.id); }); // newest first

  if (list.length === 0) {
    $('mineList').innerHTML = '<div class="empty">You have not joined or hosted any sessions yet. They will be listed here.</div>';
    return;
  }

  $('mineList').innerHTML = list.map(function (s) {
    const date = joined[s.id]
      ? new Date(joined[s.id]).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
      : '';
    return `
      <div class="box ${isEnded(s) ? 'is-ended' : ''}">
        <div class="top">
          <div>
            <h3>${esc(s.course)}</h3>
            <p class="meta">${sessionMeta(s)}</p>
            <div class="tags">
              ${statusTags(s)}
              ${isHost(s) ? '<span class="tag live">You are hosting</span>' : ''}
              ${date ? `<span class="tag">Joined ${esc(date)}</span>` : ''}
            </div>
          </div>
          ${joined[s.id] ? `<button class="act ghost" data-join="${s.id}">Leave</button>` : ''}
        </div>
        ${actions(s)}
      </div>`;
  }).join('');
}

// A session someone sent you through a link
function renderShared() {
  const box = $('sharedBox');
  if (!pendingShared || !user) {
    box.innerHTML = '';
    return;
  }

  const s = pendingShared;
  const already = !!joined[s.id];
  let button = '<button class="act" data-shared="accept">Join this session</button>';
  if (already) button = '<span class="tag live">You have joined this session</span>';
  if (isEnded(s)) button = '<span class="tag ended">This session has ended</span>';

  box.innerHTML = `
    <div class="shared">
      <p class="kicker">Someone shared a session with you</p>
      <h3>${esc(s.course)}</h3>
      <p class="meta">${sessionMeta(s)}</p>
      <div class="tags">${statusTags(s)}</div>
      <div class="btns">
        ${button}
        ${isEnded(s) ? '' : meetingLink(s)}
        <button class="act ghost" data-shared="dismiss">Not now</button>
      </div>
    </div>`;
}

// ---------- 6. Chat with graduates (the panel on the left) ----------

// Courses that people can chat about
function chatCourses() {
  const found = {};
  sessions.forEach(function (s) { found[s.course] = true; });
  graduateEntries().forEach(function (g) { found[g.course] = true; });
  return Object.keys(found).sort();
}

function renderChatCourses() {
  const select = $('chatCourse');
  const courses = chatCourses();
  const html = '<option value="">All courses</option>' + courses.map(function (c) {
    return `<option value="${esc(c)}">${esc(c)}</option>`;
  }).join('');

  if (select.dataset.html !== html) {   // only rebuild when the list changed
    const current = select.value;
    select.innerHTML = html;
    select.dataset.html = html;
    select.value = courses.includes(current) ? current : '';
  }
}

// Lets "STAT 111", "stat111" and "Stat-111" all mean the same course
function squash(text) { return String(text || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

// Does a message belong to the course that was picked or searched?
function chatMatches(m, course, query) {
  const wanted = squash(course || query);
  if (!wanted) return true;

  const messageCourse = squash(m.course);
  const about = squash(m.info);   // e.g. "completedstat111dataanalystchicago"

  if (course) {
    // from the menu: that exact course, or a graduate who completed it
    return messageCourse === wanted || about.indexOf('completed' + wanted) === 0;
  }
  // from the search box: any course that contains what was typed
  return messageCourse.includes(wanted) || about.includes(wanted);
}

// The course a new message will be filed under
function chatPostCourse() {
  const picked = $('chatCourse').value;
  if (picked) return picked;
  const typed = squash($('chatSearch').value);
  return chatCourses().find(function (c) { return squash(c) === typed; }) || '';
}

function updateChatInput() {
  const course = chatPostCourse();
  $('chatInput').placeholder = replyTarget ? 'Write a reply' : (course ? 'Write a message about ' + course : 'Write a message');
}

// Start or cancel a reply (the bar above the box shows who you are replying to)
function setReply(target) {
  replyTarget = target;
  $('replyBar').hidden = !target;
  $('replyName').textContent = target ? target.name : '';
  updateChatInput();
  if (target) $('chatInput').focus();
}

function chatMessageHtml(m, isReply, course) {
  if (m.deleted) {
    return '<div class="cmt"><p class="cmt-text muted-text">Message deleted</p></div>';
  }

  const mine = !!user && m.email === user.email;
  const when = new Date(m.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const sure = confirmKey === 'chat:' + m.id;
  const badge = m.role === 'graduate' ? '<span class="tag live">Graduate</span>' : '';
  const courseTag = !isReply && !course && m.course ? `<span class="tag">${esc(m.course)}</span>` : '';
  const replyingTo = isReply && m.replyToName ? `<p class="reply-to">Replying to ${esc(m.replyToName)}</p>` : '';
  const info = m.info ? `<p class="cmt-info">${esc(m.info)}</p>` : '';
  const del = mine
    ? `<button class="link-del ${sure ? 'confirm' : ''}" data-delchat="${m.id}">${sure ? 'Tap again to delete' : 'Delete'}</button>`
    : '';

  return `<div class="cmt ${isReply ? 'reply' : ''}"><p class="cmt-head"><b>${esc(m.name)}</b>${badge}${courseTag}<span>${esc(when)}</span><button class="link-act" data-reply="${m.id}">Reply</button>${del}</p>${replyingTo}${info}<p class="cmt-text">${esc(m.text)}</p></div>`;
}

function renderChat(goToBottom) {
  const list = $('chatList');
  const wasAtBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const previousTop = list.scrollTop;

  const course = $('chatCourse').value;
  const query = $('chatSearch').value.trim();

  // Every reply sits under the message that started the conversation
  const repliesOf = {};
  chatMessages.forEach(function (m) {
    if (m.root && m.root !== m.id) {
      if (!repliesOf[m.root]) repliesOf[m.root] = [];
      repliesOf[m.root].push(m);
    }
  });

  const threads = chatMessages
    .filter(function (m) { return !m.root || m.root === m.id; })
    .filter(function (root) {
      return [root].concat(repliesOf[root.id] || []).some(function (m) {
        return !m.deleted && chatMatches(m, course, query);
      });
    });

  const status = $('chatStatus');
  status.hidden = !((course || query) && threads.length > 0);
  status.textContent = threads.length + (threads.length === 1 ? ' conversation' : ' conversations') + ' about ' + (course || query);

  if (threads.length === 0) {
    list.innerHTML = '<div class="empty">' + (course || query
      ? 'Nothing here yet. Be the first to write about this course.'
      : 'No messages yet. Say hello, or ask a graduate about the course. Graduates have a purple Graduate label.') + '</div>';
    return;
  }

  list.innerHTML = threads.map(function (root) {
    const replies = repliesOf[root.id] || [];
    const repliesHtml = replies.length
      ? `<div class="replies">${replies.map(function (r) { return chatMessageHtml(r, true, course); }).join('')}</div>`
      : '';
    return `<div class="thread-item">${chatMessageHtml(root, false, course)}${repliesHtml}</div>`;
  }).join('');

  list.scrollTop = (goToBottom || wasAtBottom) ? list.scrollHeight : previousTop;
}

// Picking a course clears the search, and searching clears the menu
$('chatCourse').addEventListener('change', function () {
  $('chatSearch').value = '';
  setReply(null);
  renderChat(true);
});

function runChatSearch() {
  $('chatCourse').value = '';
  setReply(null);
  renderChat(true);
}
$('chatSearch').addEventListener('input', runChatSearch);
$('chatSearch').addEventListener('keydown', function (e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    runChatSearch();
    $('chatSearch').blur();   // closes the keyboard on phones
  }
});
$('chatSearchBtn').addEventListener('click', function () {
  runChatSearch();
  $('chatSearch').focus();
});

$('replyCancel').addEventListener('click', function () { setReply(null); });

$('chatForm').addEventListener('submit', function (e) {
  e.preventDefault();
  const text = norm($('chatInput').value);
  if (!text || !user) return;

  const parent = replyTarget
    ? chatMessages.find(function (x) { return x.id === replyTarget.id; })
    : null;
  const id = Date.now() * 1000 + Math.floor(Math.random() * 1000);

  chatMessages.push({
    id: id,
    name: user.name,
    email: user.email,
    role: user.role,
    course: parent ? parent.course : chatPostCourse(),
    info: user.role === 'graduate' && user.course
      ? 'Completed ' + user.course + ' · ' + user.job + (user.loc ? ', ' + user.loc : '')
      : '',
    text: text.slice(0, 500),
    at: Date.now(),
    root: parent ? (parent.root || parent.id) : id,   // which conversation it belongs to
    replyToName: parent ? parent.name : ''
  });
  if (chatMessages.length > 300) chatMessages = chatMessages.slice(-300);   // keep it small
  save(KEYS.chat, chatMessages);
  track(parent ? 'chat_reply' : 'chat_message');

  $('chatInput').value = '';
  setReply(null);
  renderChat(true);
});

function deleteChatMessage(id) {
  const m = chatMessages.find(function (x) { return x.id === id; });
  if (!m || !user || m.email !== user.email) return;   // you can only delete your own

  const startsConversation = !m.root || m.root === m.id;
  const hasReplies = chatMessages.some(function (x) { return x.root === m.id && x.id !== m.id; });

  if (startsConversation && hasReplies) {
    // keep the replies, show "Message deleted" in its place
    m.deleted = true;
    m.text = '';
    m.info = '';
  } else {
    chatMessages = chatMessages.filter(function (x) { return x.id !== id; });
  }

  // a "Message deleted" with no replies left is removed too
  chatMessages = chatMessages.filter(function (x) {
    return !(x.deleted && !chatMessages.some(function (y) { return y.root === x.id && y.id !== x.id; }));
  });

  save(KEYS.chat, chatMessages);
  if (replyTarget && replyTarget.id === id) setReply(null);
  renderChat(false);
  showToast('Message deleted');
}

$('chatList').addEventListener('click', function (e) {
  const replyBtn = e.target.closest('[data-reply]');
  if (replyBtn) {
    const m = chatMessages.find(function (x) { return x.id === Number(replyBtn.dataset.reply); });
    if (m && !m.deleted) setReply({ id: m.id, name: m.name });
    return;
  }

  const del = e.target.closest('[data-delchat]');
  if (!del) return;
  const id = Number(del.dataset.delchat);
  askTwice('chat:' + id, function () { deleteChatMessage(id); });
});

// Phones: the Chat button opens the panel, Close shuts it
$('chatToggle').addEventListener('click', function () { $('chatPanel').classList.add('open'); });
$('chatClose').addEventListener('click', function () { $('chatPanel').classList.remove('open'); });

// ---------- 7. Drawing everything ----------
// Draws everything again, keeping half-typed session messages and the cursor
function renderAll() {
  const drafts = {};
  document.querySelectorAll('form[data-comment] input').forEach(function (input) {
    if (input.value) drafts[input.form.dataset.comment] = input.value;
  });
  const active = document.activeElement;
  const focusKey = active && active.form && active.form.dataset ? active.form.dataset.comment : null;

  renderShared();
  renderSessions();
  renderMine();
  renderChatCourses();
  renderChat(false);

  document.querySelectorAll('form[data-comment] input').forEach(function (input) {
    const saved = drafts[input.form.dataset.comment];
    if (saved) input.value = saved;
  });
  if (focusKey) {
    const again = document.querySelector('form[data-comment="' + focusKey + '"] input');
    if (again) again.focus();
  }
}

// ---------- 8. Tabs ----------
function showTab(name) {
  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.setAttribute('aria-selected', tab.dataset.tab === name);
  });
  $('sessionsPane').hidden = name !== 'sessions';
  $('minePane').hidden = name !== 'mine';
}

document.querySelectorAll('.tab').forEach(function (tab) {
  tab.addEventListener('click', function () { showTab(tab.dataset.tab); });
});

// ---------- 9. Search ----------
$('fCourse').addEventListener('input', renderAll);
$('fLoc').addEventListener('input', renderAll);

// ---------- 10. Hosting a session ----------
$('hostToggle').addEventListener('click', function () {
  $('hostForm').classList.toggle('open');
});

// Switch between the "Where" box and the "Meeting link" box
function setMode() {
  const online = $('hMode').value === 'online';
  $('wherebox').hidden = online;
  $('linkbox').hidden = !online;
  $('hLoc').required = !online;
  $('hLink').required = online;
}
$('hMode').addEventListener('change', setMode);

// "Happening now" means no day and time is needed
function setLive() {
  $('hWhen').required = !$('hLive').checked;
}
$('hLive').addEventListener('change', setLive);

$('hostForm').addEventListener('submit', function (e) {
  e.preventDefault();
  const online = $('hMode').value === 'online';
  const live = $('hLive').checked;

  sessions.unshift({
    id: Date.now(),
    field: norm($('hField').value),
    level: $('hLevel').value,
    course: norm($('hCourse').value).toUpperCase(),
    when: live ? 'Now' : norm($('hWhen').value),
    duration: Number($('hDuration').value),
    ended: false,
    online: online,
    link: $('hLink').value.trim(),
    loc: online ? 'Online' : norm($('hLoc').value),
    host: norm($('hName').value),
    hostEmail: user ? user.email : '',
    desc: $('hDesc').value.trim(),
    live: live,
    count: 1
  });

  save(KEYS.sessions, sessions);
  track('host_session');
  this.reset();
  setMode();
  setLive();
  this.classList.remove('open');
  renderAll();
});

// ---------- 11. Joining, ending, sharing, deleting ----------
function toggleJoin(e) {
  const id = Number(e.target.dataset.join);
  if (!id) return;
  if (joined[id]) {
    delete joined[id];          // leave
  } else {
    joined[id] = Date.now();    // join, and remember when
    track('join_session');
  }
  save(joinedKey(), joined);
  renderAll();
}

// Small message that pops up, e.g. "Copied"
let toastTimer;
function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { toast.classList.remove('show'); }, 2500);
}

function sessionMessage(s) {
  let text = `${s.course} study session (${s.field}, Level ${s.level})\n${s.when} · ${s.loc}`;
  if (s.duration) text += `\nLasts ${durationText(s.duration)}`;
  text += `\nHosted by ${s.host}`;
  if (isEnded(s)) text += '\n(This session has ended)';
  else if (s.online && isSafeLink(s.link)) text += `\nMeeting link: ${s.link}`;
  return text;
}

async function shareSession(id, card) {
  const s = sessions.find(function (x) { return x.id === id; });
  if (!s) return;
  const text = sessionMessage(s);
  const url = shareLink(s);   // opening this link takes the receiver to the website
  track('share_session');

  // 1. The phone's own share menu (WhatsApp, Messages, Telegram and so on)
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Coursemates: ' + s.course, text: text, url: url });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;   // the person closed the share menu
    }
  }

  // 2. No share menu on this device: copy the message instead
  try {
    await navigator.clipboard.writeText(text + '\n' + url);
    showToast('Copied. Paste it into any app.');
    return;
  } catch (err) { /* fall through */ }

  // 3. Last resort: show the text so it can be copied by hand
  const box = card.querySelector('.sharebox');
  box.innerHTML = '<textarea readonly rows="5" aria-label="Session details to copy">' + esc(text + '\n' + url) + '</textarea>';
  box.querySelector('textarea').select();
}

// First tap asks "are you sure?", second tap does it
function askTwice(key, action) {
  clearTimeout(confirmTimer);
  if (confirmKey === key) {
    confirmKey = null;
    action();
    return;
  }
  confirmKey = key;
  confirmTimer = setTimeout(function () { confirmKey = null; renderAll(); }, 4000);
  renderAll();
}

function endSession(id) {
  const s = sessions.find(function (x) { return x.id === id; });
  if (!s || !isHost(s)) return;
  s.ended = true;
  s.endedAt = Date.now();
  save(KEYS.sessions, sessions);
  track('end_session');
  renderAll();
  showToast('Session marked as ended');
}

function removeSession(id) {
  const s = sessions.find(function (x) { return x.id === id; });
  if (!s || !isHost(s)) return;
  sessions = sessions.filter(function (x) { return x.id !== id; });
  delete joined[id];
  delete comments['sess:' + id];
  save(KEYS.sessions, sessions);
  save(joinedKey(), joined);
  save(KEYS.comments, comments);
  track('delete_session');
  renderAll();
  showToast('Session deleted');
}

// ---------- 12. Session chat ----------
function deleteComment(key, id) {
  const list = comments[key] || [];
  const c = list.find(function (x) { return x.id === id; });
  if (!c || !user || c.email !== user.email) return;   // you can only delete your own
  comments[key] = list.filter(function (x) { return x.id !== id; });
  save(KEYS.comments, comments);
  renderAll();
  showToast('Message deleted');
}

// Open/close a session's chat box, or delete one of your messages. Returns true if it handled the tap.
function handleThreadClick(e) {
  const toggle = e.target.closest('[data-thread]');
  if (toggle) {
    const key = toggle.dataset.thread;
    openThreads[key] = !openThreads[key];
    renderAll();
    return true;
  }

  const del = e.target.closest('[data-delcmt]');
  if (del) {
    const parts = del.dataset.delcmt.split('|');
    const key = parts[0];
    const id = Number(parts[1]);
    askTwice('cmt:' + id, function () { deleteComment(key, id); });
    return true;
  }

  return false;
}

// Sending a message in a session's chat
function handleCommentSubmit(e) {
  const key = e.target.dataset.comment;
  if (!key) return;
  e.preventDefault();

  const input = e.target.querySelector('input');
  const text = norm(input.value);
  if (!text || !user) return;

  if (!comments[key]) comments[key] = [];
  comments[key].push({
    id: Date.now() * 1000 + Math.floor(Math.random() * 1000),
    name: user.name,
    email: user.email,
    text: text.slice(0, 500),
    at: Date.now()
  });
  save(KEYS.comments, comments);
  track('message_posted');

  input.value = '';
  renderAll();
}

// ---------- 13. Click handling for the session lists ----------
function handleSessionClick(e) {
  const shareBtn = e.target.closest('[data-share]');
  if (shareBtn) {
    shareSession(Number(shareBtn.dataset.share), shareBtn.closest('.box'));
    return;
  }

  if (handleThreadClick(e)) return;

  const endBtn = e.target.closest('[data-end]');
  if (endBtn) {
    const id = Number(endBtn.dataset.end);
    askTwice('end:' + id, function () { endSession(id); });
    return;
  }

  const removeBtn = e.target.closest('[data-remove]');
  if (removeBtn) {
    const id = Number(removeBtn.dataset.remove);
    askTwice('rm:' + id, function () { removeSession(id); });
    return;
  }

  toggleJoin(e);
}

$('sessionList').addEventListener('click', handleSessionClick);
$('mineList').addEventListener('click', handleSessionClick);
$('sessionList').addEventListener('submit', handleCommentSubmit);
$('mineList').addEventListener('submit', handleCommentSubmit);

// ---------- 14. Opening a shared link ----------
$('sharedBox').addEventListener('click', function (e) {
  const action = e.target.dataset.shared;
  if (!action) return;

  if (action === 'accept' && pendingShared) {
    const s = pendingShared;
    if (!sessions.some(function (x) { return x.id === s.id; })) {
      sessions.unshift(s);
      save(KEYS.sessions, sessions);
    }
    joined[s.id] = Date.now();
    save(joinedKey(), joined);
    track('join_session');
    clearSharedLink();
    renderAll();
    showTab('mine');
    showToast('You joined ' + s.course);
    return;
  }

  clearSharedLink();   // "Not now"
  renderAll();
});

// If a link is opened while the site is already open
window.addEventListener('hashchange', function () {
  pendingShared = readSharedFromLink();
  renderAll();
});

// ---------- 15. Light and dark mode ----------
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('themeBtn').textContent = theme === 'light' ? 'Dark mode' : 'Light mode';
  save(KEYS.theme, theme);
}

$('themeBtn').addEventListener('click', function () {
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
});

// ---------- 16. Sign up, sign in and welcome ----------
function showUser() {
  $('auth').hidden = !!user;     // sign up / sign in screen shows when nobody is signed in
  $('who').hidden = !user;       // "Welcome, name" shows when someone is

  const name = user ? user.name : '';
  $('whoName').textContent = name;
  $('footName').textContent = name;
  $('foot').hidden = !user;

  // The chat on the left is only for people who are signed in
  $('chatPanel').hidden = !user;
  $('chatToggle').hidden = !user;
  if (!user) $('chatPanel').classList.remove('open');

  // Fill the name into the host form (defaultValue keeps it after a reset)
  $('hName').defaultValue = name;
  $('hName').value = name;
}

// Tells the creator someone new signed up (needs NOTIFY_TOPIC above)
function notifyCreator(role) {
  if (!NOTIFY_TOPIC) return;
  fetch('https://ntfy.sh/' + encodeURIComponent(NOTIFY_TOPIC), {
    method: 'POST',
    headers: { 'Title': 'New person on Coursemates' },
    body: 'A new ' + role + ' just created an account.'
  }).catch(function () { /* the site works fine without it */ });
}

// "I'm new" (sign up) or "I have an account" (sign in)
let authMode = 'signup';

// Graduates fill in the course they completed
function setGradFields() {
  const show = authMode === 'signup' && $('aRole').value === 'graduate';
  $('gradFields').hidden = !show;
  ['aField', 'aCourse', 'aJob', 'aLoc'].forEach(function (id) { $(id).required = show; });
}
$('aRole').addEventListener('change', setGradFields);

function setAuthMode(mode, message) {
  authMode = mode;
  const signup = mode === 'signup';

  document.querySelectorAll('.switch-btn').forEach(function (btn) {
    btn.setAttribute('aria-selected', btn.dataset.auth === mode);
  });
  $('signupFields').hidden = !signup;
  $('roleBox').hidden = !signup;
  $('aName').required = signup;
  $('authSubmit').textContent = signup ? 'Create my account' : 'Sign in';
  setGradFields();

  $('authMsg').hidden = !message;
  $('authMsg').textContent = message || '';
}

function defaultAuthMode() {
  return Object.keys(accounts).length ? 'signin' : 'signup';
}

document.querySelectorAll('.switch-btn').forEach(function (btn) {
  btn.addEventListener('click', function () { setAuthMode(btn.dataset.auth); });
});

function startSession(account) {
  user = account;
  save(KEYS.user, user);
  joined = load(joinedKey(), {});
  $('authForm').reset();
  setAuthMode(defaultAuthMode());
  showUser();
  renderAll();
}

$('authForm').addEventListener('submit', function (e) {
  e.preventDefault();
  const email = $('aEmail').value.trim().toLowerCase();

  if (authMode === 'signup') {
    if (accounts[email]) {
      setAuthMode('signin', 'That email already has an account. Sign in instead.');
      return;
    }

    const account = { name: norm($('aName').value), email: email, role: $('aRole').value };
    if (account.role === 'graduate') {
      account.field = norm($('aField').value);
      account.level = $('aLevel').value;
      account.course = norm($('aCourse').value).toUpperCase();
      account.job = norm($('aJob').value);
      account.loc = norm($('aLoc').value);
      account.region = $('aRegion').value;
    }

    accounts[email] = account;
    save(KEYS.accounts, accounts);
    notifyCreator(account.role);
    track('sign_up');
    startSession(account);
    return;
  }

  if (!accounts[email]) {
    setAuthMode('signup', 'We could not find that email on this device. Create an account instead.');
    return;
  }
  track('sign_in');
  startSession(accounts[email]);
});

$('signOut').addEventListener('click', function () {
  user = null;
  save(KEYS.user, null);
  joined = {};
  openThreads = {};
  setReply(null);
  setAuthMode(defaultAuthMode());
  showUser();
  renderAll();
  showTab('sessions');
});

// ---------- 17. Cover screen ----------
function hideSplash() { $('splash').classList.add('hide'); }
$('splash').addEventListener('click', hideSplash);
setTimeout(hideSplash, 2200);

// ---------- 18. Start ----------
applyTheme(load(KEYS.theme, 'dark'));
setMode();
setLive();
setAuthMode(defaultAuthMode());
showUser();
showTab('sessions');
renderAll();