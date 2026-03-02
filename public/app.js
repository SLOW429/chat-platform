const socket = io();

const joinScreen = document.getElementById("joinScreen");
const app = document.getElementById("app");
const nameInput = document.getElementById("nameInput");
const ownerPasswordInput = document.getElementById("ownerPasswordInput");
const joinBtn = document.getElementById("joinBtn");
const joinError = document.getElementById("joinError");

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
const sendBtn = document.getElementById("sendBtn");

const publicTabBtn = document.getElementById("publicTabBtn");
const privateTabBtn = document.getElementById("privateTabBtn");
const chatTitle = document.getElementById("chatTitle");
const chatSubTitle = document.getElementById("chatSubTitle");

const ownerPanel = document.getElementById("ownerPanel");
const adminTargetInput = document.getElementById("adminTargetInput");
const badgeSelect = document.getElementById("badgeSelect");
const setBadgeBtn = document.getElementById("setBadgeBtn");
const muteBtn = document.getElementById("muteBtn");
const unmuteBtn = document.getElementById("unmuteBtn");
const kickBtn = document.getElementById("kickBtn");
const banBtn = document.getElementById("banBtn");
const unbanBtn = document.getElementById("unbanBtn");

let me = null;
let allBadges = [];
let onlineUsers = [];
let currentMode = "public";
let currentPrivateUser = null;
let publicMessages = [];
let privateMessages = [];
let replyTo = null;
let typingTimer = null;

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

function renderPins(pins = []) {
  pinsList.innerHTML = "";
  if (!pins.length) {
    pinsList.innerHTML = `<div class="pin-card">لا يوجد رسائل مثبتة.</div>`;
    return;
  }

  pins.forEach((m) => {
    const div = document.createElement("div");
    div.className = "pin-card";
    div.innerHTML = `<div><strong>${escapeHtml(m.from)}</strong></div><div>${escapeHtml(m.text)}</div>`;
    pinsList.appendChild(div);
  });
}

function renderUsers() {
  const query = userSearch.value.trim().toLowerCase();
  const filtered = onlineUsers.filter((u) => u.name.toLowerCase().includes(query));
  onlineCount.textContent = String(filtered.length);
  usersList.innerHTML = "";

  filtered.forEach((u) => {
    const item = document.createElement("div");
    item.className = "user-card" + (currentPrivateUser === u.name ? " active" : "");
    item.innerHTML = `
      <div class="row between center gap8">
        <div>
          <div><strong>${escapeHtml(u.name)}</strong></div>
          <div class="label">${escapeHtml(u.badge)} ${u.muted ? "• مكتوم" : ""}</div>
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
    رد على: <strong>${escapeHtml(replyTo.from)}</strong> - ${escapeHtml(replyTo.text)}
    <button id="cancelReplyBtn">إلغاء</button>
  `;

  document.getElementById("cancelReplyBtn").addEventListener("click", () => {
    replyTo = null;
    renderReplyPreview();
  });
}

function messageActions(message) {
  if (message.type === "system") return "";

  const canPin =
    ["Owner", "Admin", "Moderator", "Super Admin", "Co-Owner"].includes(me.badge) &&
    currentMode === "public";

  const canDelete = me.badge === "Owner" && currentMode === "public";

  return `
    <div class="message-actions">
      <button class="action-btn" data-reply="${message.id}">رد</button>
      ${canPin ? `<button class="action-btn" data-pin="${message.id}">تثبيت</button>` : ""}
      ${canDelete ? `<button class="action-btn" data-delete="${message.id}">حذف</button>` : ""}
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
        setStatus("تم التثبيت.");
      });
    });
  });

  messagesBox.querySelectorAll("[data-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-delete");
      socket.emit("admin:delete-message", { messageId: id }, (res) => {
        if (!res?.ok) return setStatus(res?.error || "فشل الحذف");
        publicMessages = res.publicMessages || [];
        renderMessages();
        setStatus("تم حذف الرسالة.");
      });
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
    const isSelf = me && m.from === me.name;
    const card = document.createElement("div");
    card.className = "message-card" + (isSelf ? " self" : "");

    const repliedBlock = m.replyTo
      ? `<div class="label">رد على: ${escapeHtml(m.replyTo.from)} - ${escapeHtml(m.replyTo.text)}</div>`
      : "";

    card.innerHTML = `
      <div class="message-top">
        <div class="message-meta">
          <strong>${escapeHtml(m.from)}</strong>
          <span class="tiny-pill">${escapeHtml(m.badge || "Member")}</span>
          ${m.to ? `<span class="tiny-pill">إلى ${escapeHtml(m.to)}</span>` : ""}
        </div>
        <div class="label">${new Date(m.createdAt).toLocaleTimeString()}</div>
      </div>
      ${repliedBlock}
      <div>${escapeHtml(m.text)}</div>
      ${messageActions(m)}
    `;

    messagesBox.appendChild(card);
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

function fillBadges() {
  badgeSelect.innerHTML = "";
  allBadges.forEach((badge) => {
    const option = document.createElement("option");
    option.value = badge;
    option.textContent = badge;
    badgeSelect.appendChild(option);
  });
}

function adminAction(eventName) {
  const targetName = adminTargetInput.value.trim();
  if (!targetName) return setStatus("اكتب اسم العضو أولًا.");

  const payload = { targetName };
  if (eventName === "admin:set-badge") {
    payload.badge = badgeSelect.value;
  }

  socket.emit(eventName, payload, (res) => {
    if (!res?.ok) return setStatus(res?.error || "فشل تنفيذ الأمر");

    if (res.onlineUsers) {
      onlineUsers = res.onlineUsers;
      renderUsers();
    }

    if (res.publicMessages) {
      publicMessages = res.publicMessages;
      renderMessages();
    }

    setStatus("تم التنفيذ.");
  });
}

function sendMessage() {
  const text = messageInput.value.trim();
  if (!text) return;

  if (currentMode === "public") {
    socket.emit("message:public", { text, replyTo }, (res) => {
      if (!res?.ok) return setStatus(res?.error || "فشل الإرسال");
      messageInput.value = "";
      replyTo = null;
      renderReplyPreview();
    });
  } else {
    if (!currentPrivateUser) return setStatus("اختر عضوًا أولًا.");
    socket.emit("message:private", { toName: currentPrivateUser, text, replyTo }, (res) => {
      if (!res?.ok) return setStatus(res?.error || "فشل الإرسال");
      messageInput.value = "";
      replyTo = null;
      renderReplyPreview();
    });
  }
}

joinBtn.addEventListener("click", () => {
  const name = nameInput.value.trim();
  const password = ownerPasswordInput.value.trim();

  socket.emit("join", { name, password }, (res) => {
    if (!res?.ok) {
      joinError.textContent = res?.error || "فشل الدخول";
      return;
    }

    me = res.user;
    allBadges = res.allBadges || [];
    publicMessages = res.publicMessages || [];
    onlineUsers = res.onlineUsers || [];

    meName.textContent = me.name;
    meBadge.textContent = me.badge;

    if (me.badge === "Owner") {
      ownerPanel.classList.remove("hidden");
      fillBadges();
    }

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

setBadgeBtn?.addEventListener("click", () => adminAction("admin:set-badge"));
muteBtn?.addEventListener("click", () => adminAction("admin:mute"));
unmuteBtn?.addEventListener("click", () => adminAction("admin:unmute"));
kickBtn?.addEventListener("click", () => adminAction("admin:kick"));
banBtn?.addEventListener("click", () => adminAction("admin:ban"));
unbanBtn?.addEventListener("click", () => adminAction("admin:unban"));

socket.on("presence:update", (list) => {
  onlineUsers = list || [];
  renderUsers();
});

socket.on("self:update", ({ badge }) => {
  if (!badge) return;
  me.badge = badge;
  meBadge.textContent = badge;
});

socket.on("message:new", (msg) => {
  publicMessages.push(msg);
  if (currentMode === "public") renderMessages();
});

socket.on("messages:replace", (list) => {
  publicMessages = list || [];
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

  setStatus(`رسالة خاصة جديدة من/إلى ${otherParty}`);
});

socket.on("typing:public", ({ name }) => {
  if (currentMode !== "public") return;
  typingBox.textContent = `${name} يكتب الآن...`;
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    typingBox.textContent = "";
  }, 1200);
});

socket.on("typing:private", ({ from }) => {
  if (currentMode !== "private" || currentPrivateUser !== from) return;
  typingBox.textContent = `${from} يكتب الآن...`;
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    typingBox.textContent = "";
  }, 1200);
});

socket.on("pins:update", (pins) => {
  renderPins(pins || []);
});

socket.on("force:logout", ({ reason }) => {
  alert(reason || "تم إخراجك من الشات.");
  location.reload();
});
