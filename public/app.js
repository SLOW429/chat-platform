const socket = io();

const joinScreen = document.getElementById("joinScreen");
const app = document.getElementById("app");
const nameInput = document.getElementById("nameInput");
const ownerPasswordInput = document.getElementById("ownerPasswordInput");
const avatarInput = document.getElementById("avatarInput");
const joinAvatarPreview = document.getElementById("joinAvatarPreview");
const joinBtn = document.getElementById("joinBtn");
const joinError = document.getElementById("joinError");

const myAvatar = document.getElementById("myAvatar");
const changeAvatarInput = document.getElementById("changeAvatarInput");
const meName = document.getElementById("meName");
const meBadge = document.getElementById("meBadge");

const usersList = document.getElementById("usersList");
const onlineCount = document.getElementById("onlineCount");
const userSearch = document.getElementById("userSearch");
const pinsList = document.getElementById("pinsList");

const messagesBox = document.getElementById("messages");
const typingBox = document.getElementById("typingBox");
const replyPreview = document.getElementById("replyPreview");
const statusBar = document.getElementById("statusBar");
const messageInput = document.getElementById("messageInput");
const messageImageInput = document.getElementById("messageImageInput");
const gifInput = document.getElementById("gifInput");
const sendBtn = document.getElementById("sendBtn");
const publicTabBtn = document.getElementById("publicTabBtn");
const privateTabBtn = document.getElementById("privateTabBtn");
const chatTitle = document.getElementById("chatTitle");
const chatSubTitle = document.getElementById("chatSubTitle");

const emojiButtons = document.querySelectorAll(".emoji-btn");

const DEFAULT_AVATAR = "data:image/svg+xml;utf8," + encodeURIComponent(`
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
    <rect width="120" height="120" rx="60" fill="#3b82f6"/>
    <circle cx="60" cy="45" r="22" fill="white"/>
    <path d="M25 100c8-18 21-28 35-28s27 10 35 28" fill="white"/>
  </svg>
`);

let me = null;
let myJoinAvatarData = "";
let onlineUsers = [];
let currentMode = "public";
let currentPrivateUser = null;
let publicMessages = [];
let privateMessages = [];
let replyTo = null;
let typingTimer = null;
let pendingImageData = "";

joinAvatarPreview.src = DEFAULT_AVATAR;
myAvatar.src = DEFAULT_AVATAR;

function setStatus(text = "") {
  statusBar.textContent = text;
  if (!text) return;
  setTimeout(() => {
    if (statusBar.textContent === text) statusBar.textContent = "";
  }, 2500);
}

function escapeHtml(text = "") {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function avatarSrc(src) {
  return src || DEFAULT_AVATAR;
}

function readImageFile(file, cb) {
  if (!file || !file.type.startsWith("image/")) return cb("");
  const reader = new FileReader();
  reader.onload = () => cb(String(reader.result || ""));
  reader.readAsDataURL(file);
}

function renderPins(pins = []) {
  pinsList.innerHTML = "";
  if (!pins.length) {
    pinsList.innerHTML = `<div class="pin-card">لا يوجد رسائل مثبتة.</div>`;
    return;
  }

  pins.forEach((m) => {
    const div = document.createElement("div");
    div.className = "pin-card";
    div.innerHTML = `<strong>${escapeHtml(m.from)}</strong><div>${escapeHtml(m.text)}</div>`;
    pinsList.appendChild(div);
  });
}

function renderUsers() {
  const q = userSearch.value.trim().toLowerCase();
  const filtered = onlineUsers.filter((u) => u.name.toLowerCase().includes(q));
  onlineCount.textContent = String(filtered.length);
  usersList.innerHTML = "";

  filtered.forEach((u) => {
    const item = document.createElement("div");
    item.className = "user-card" + (currentPrivateUser === u.name ? " active" : "");
    item.innerHTML = `
      <div class="row between center gap8">
        <div class="row gap8 center">
          <img class="avatar small" src="${avatarSrc(u.avatar)}" alt="avatar" />
          <div>
            <div><strong>${escapeHtml(u.name)}</strong></div>
            <div class="label">${escapeHtml(u.badge)}</div>
          </div>
        </div>
        <button class="action-btn" data-private="${escapeHtml(u.name)}">خاص</button>
      </div>
    `;
    usersList.appendChild(item);
  });

  usersList.querySelectorAll("[data-private]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-private");
      if (!target || !me || target === me.name) return;
      openPrivate(target);
    });
  });
}

function renderReplyPreview() {
  if (!replyTo) {
    replyPreview.classList.add("hidden");
    replyPreview.innerHTML = "";
    return;
  }

  replyPreview.classList.remove("hidden");
  replyPreview.innerHTML = `
    رد على: <strong>${escapeHtml(replyTo.from)}</strong>
    <button id="cancelReplyBtn">إلغاء</button>
  `;
  document.getElementById("cancelReplyBtn").addEventListener("click", () => {
    replyTo = null;
    renderReplyPreview();
  });
}

function renderReactions(message) {
  const reactions = message.reactions || {};
  const items = Object.entries(reactions).map(([emoji, users]) => {
    return `<button class="react-btn" data-react="${message.id}" data-emoji="${escapeHtml(emoji)}">${emoji} ${users.length}</button>`;
  });
  return `<div class="reaction-row">${items.join("")}</div>`;
}

function renderMessageHtml(m) {
  const isSelf = me && m.from === me.name;
  const repliedBlock = m.replyTo
    ? `<div class="label">رد على: ${escapeHtml(m.replyTo.from)} - ${escapeHtml(m.replyTo.text || "")}</div>`
    : "";

  const mediaBlock = `
    ${m.image ? `<div class="message-media"><img src="${m.image}" alt="message image" /></div>` : ""}
    ${m.gif ? `<div class="message-media"><img src="${escapeHtml(m.gif)}" alt="gif" /></div>` : ""}
  `;

  return `
    <div class="message-card ${isSelf ? "self" : ""}" data-mid="${m.id}">
      <div class="message-top">
        <div class="message-meta">
          <img class="avatar small" src="${avatarSrc(m.avatar)}" alt="avatar" />
          <strong>${escapeHtml(m.from)}</strong>
          <span class="tiny-pill">${escapeHtml(m.badge || "Member")}</span>
          ${m.to ? `<span class="tiny-pill">إلى ${escapeHtml(m.to)}</span>` : ""}
        </div>
        <div class="label">${new Date(m.createdAt).toLocaleTimeString()}</div>
      </div>
      ${repliedBlock}
      ${m.text ? `<div>${escapeHtml(m.text)}</div>` : ""}
      ${mediaBlock}
      ${m.type !== "system" ? `
      <div class="message-actions">
        <button class="action-btn" data-reply="${m.id}">رد</button>
        ${["Owner","Admin","Moderator"].includes(me.badge) && currentMode === "public" ? `<button class="action-btn" data-pin="${m.id}">تثبيت</button>` : ""}
        ${currentMode === "public" ? `<button class="action-btn" data-quickreact="${m.id}" data-emoji="🔥">🔥</button>` : ""}
        ${currentMode === "public" ? `<button class="action-btn" data-quickreact="${m.id}" data-emoji="❤️">❤️</button>` : ""}
      </div>
      ${currentMode === "public" ? renderReactions(m) : ""}
      ` : ""}
    </div>
  `;
}

function bindMessageActions() {
  messagesBox.querySelectorAll("[data-reply]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-reply");
      const listRef = currentMode === "public" ? publicMessages : privateMessages;
      replyTo = listRef.find((m) => m.id === id) || null;
      renderReplyPreview();
    });
  });

  messagesBox.querySelectorAll("[data-pin]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-pin");
      socket.emit("message:pin", { messageId: id }, (res) => {
        if (!res?.ok) return setStatus(res?.error || "فشل التثبيت");
        renderPins(res.pinnedMessages || []);
      });
    });
  });

  messagesBox.querySelectorAll("[data-quickreact], [data-react]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-quickreact") || btn.getAttribute("data-react");
      const emoji = btn.getAttribute("data-emoji");
      socket.emit("message:react", { messageId: id, emoji });
    });
  });
}

function renderMessages() {
  const list = currentMode === "public" ? publicMessages : privateMessages;
  messagesBox.innerHTML = "";

  if (!list.length) {
    messagesBox.innerHTML = `<div class="message-card">لا توجد رسائل بعد.</div>`;
    return;
  }

  list.forEach((m) => {
    messagesBox.insertAdjacentHTML("beforeend", renderMessageHtml(m));
  });

  bindMessageActions();
  messagesBox.scrollTop = messagesBox.scrollHeight;
}

function switchToPublic() {
  currentMode = "public";
  currentPrivateUser = null;
  publicTabBtn.classList.add("active");
  privateTabBtn.classList.remove("active");
  chatTitle.textContent = "الشات العام";
  chatSubTitle.textContent = "محادثة عامة مباشرة";
  typingBox.textContent = "";
  renderMessages();
}

function openPrivate(targetName) {
  currentMode = "private";
  currentPrivateUser = targetName;
  privateTabBtn.classList.add("active");
  publicTabBtn.classList.remove("active");
  chatTitle.textContent = `شات خاص مع ${targetName}`;
  chatSubTitle.textContent = "محادثة خاصة مباشرة";
  socket.emit("thread:get", { withUser: targetName }, (res) => {
    if (!res?.ok) return setStatus(res?.error || "فشل تحميل المحادثة");
    privateMessages = res.messages || [];
    renderUsers();
    renderMessages();
  });
}

function clearSendExtras() {
  pendingImageData = "";
  messageImageInput.value = "";
  gifInput.value = "";
}

function sendMessage() {
  const text = messageInput.value.trim();
  const gif = gifInput.value.trim();

  if (currentMode === "public") {
    socket.emit("message:public", { text, imageData: pendingImageData, gif, replyTo }, (res) => {
      if (!res?.ok) return setStatus(res?.error || "فشل الإرسال");
      messageInput.value = "";
      replyTo = null;
      renderReplyPreview();
      clearSendExtras();
    });
  } else {
    if (!currentPrivateUser) return setStatus("اختر عضوًا أولًا.");
    socket.emit("message:private", { toName: currentPrivateUser, text, imageData: pendingImageData, gif, replyTo }, (res) => {
      if (!res?.ok) return setStatus(res?.error || "فشل الإرسال");
      messageInput.value = "";
      replyTo = null;
      renderReplyPreview();
      clearSendExtras();
    });
  }
}

joinBtn.addEventListener("click", () => {
  const name = nameInput.value.trim();
  const password = ownerPasswordInput.value.trim();

  socket.emit("join", { name, password, avatarData: myJoinAvatarData }, (res) => {
    if (!res?.ok) {
      joinError.textContent = res?.error || "فشل الدخول";
      return;
    }

    me = res.user;
    publicMessages = res.publicMessages || [];
    onlineUsers = res.onlineUsers || [];

    meName.textContent = me.name;
    meBadge.textContent = me.badge;
    myAvatar.src = avatarSrc(me.avatar);

    renderPins(res.pinnedMessages || []);
    renderUsers();
    renderMessages();

    joinScreen.classList.add("hidden");
    app.classList.remove("hidden");
    joinError.textContent = "";
  });
});

nameInput.addEventListener("input", () => {
  ownerPasswordInput.classList.toggle("hidden", nameInput.value.trim().toLowerCase() !== "wegza");
});

nameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") joinBtn.click();
});

ownerPasswordInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") joinBtn.click();
});

avatarInput.addEventListener("change", (e) => {
  readImageFile(e.target.files?.[0], (data) => {
    myJoinAvatarData = data;
    joinAvatarPreview.src = data || DEFAULT_AVATAR;
  });
});

changeAvatarInput.addEventListener("change", (e) => {
  readImageFile(e.target.files?.[0], (data) => {
    if (!data) return;
    socket.emit("profile:update-avatar", { avatarData: data }, (res) => {
      if (!res?.ok) return setStatus(res?.error || "فشل تحديث الصورة");
      if (me) me.avatar = res.avatar;
      myAvatar.src = avatarSrc(res.avatar);
    });
  });
});

messageImageInput.addEventListener("change", (e) => {
  readImageFile(e.target.files?.[0], (data) => {
    pendingImageData = data;
    if (data) setStatus("الصورة جاهزة للإرسال.");
  });
});

emojiButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    messageInput.value += btn.getAttribute("data-emoji");
    messageInput.focus();
  });
});

sendBtn.addEventListener("click", sendMessage);

messageInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendMessage();

  if (currentMode === "public") {
    socket.emit("typing:public");
  } else if (currentPrivateUser) {
    socket.emit("typing:private", { toName: currentPrivateUser });
  }
});

publicTabBtn.addEventListener("click", switchToPublic);

privateTabBtn.addEventListener("click", () => {
  if (!currentPrivateUser) return setStatus("اختر عضوًا من القائمة أولًا.");
  openPrivate(currentPrivateUser);
});

userSearch.addEventListener("input", renderUsers);

socket.on("presence:update", (list) => {
  onlineUsers = list || [];
  renderUsers();
});

socket.on("profile:self", (user) => {
  me = user;
  meName.textContent = me.name;
  meBadge.textContent = me.badge;
  myAvatar.src = avatarSrc(me.avatar);
});

socket.on("message:new", (msg) => {
  publicMessages.push(msg);
  if (currentMode === "public") renderMessages();
});

socket.on("message:private:new", (msg) => {
  if (!me) return;
  const isMine = msg.from === me.name || msg.to === me.name;
  if (!isMine) return;

  const otherParty = msg.from === me.name ? msg.to : msg.from;
  if (currentMode === "private" && currentPrivateUser === otherParty) {
    privateMessages.push(msg);
    renderMessages();
  }

  setStatus(`رسالة خاصة جديدة مع ${otherParty}`);
});

socket.on("message:reactions", ({ messageId, reactions }) => {
  const msg = publicMessages.find((m) => m.id === messageId);
  if (!msg) return;
  msg.reactions = reactions;
  if (currentMode === "public") renderMessages();
});

socket.on("typing:public", ({ name }) => {
  if (currentMode !== "public") return;
  typingBox.textContent = `${name} يكتب الآن...`;
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => (typingBox.textContent = ""), 1200);
});

socket.on("typing:private", ({ from }) => {
  if (currentMode !== "private" || currentPrivateUser !== from) return;
  typingBox.textContent = `${from} يكتب الآن...`;
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => (typingBox.textContent = ""), 1200);
});

socket.on("pins:update", (pins) => {
  renderPins(pins || []);
});