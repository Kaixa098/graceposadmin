import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore,
  collection,
  getDocs,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ADMIN_PIN = "bubur123";
const PIN_SESSION_KEY = "grace_admin_unlocked";

const pinOverlay = document.getElementById("pinOverlay");
const adminApp = document.getElementById("adminApp");
const pinInput = document.getElementById("pinInput");
const pinError = document.getElementById("pinError");
const pinSubmit = document.getElementById("pinSubmit");
const btnLock = document.getElementById("btnLock");
const modal = document.getElementById("modalBackdrop");

function unlockAdmin() {
  sessionStorage.setItem(PIN_SESSION_KEY, "1");
  pinOverlay.style.display = "none";
  adminApp.style.display = "block";
  pinError.textContent = "";
  pinInput.value = "";
  startFirestoreListener();
}

function lockAdmin() {
  sessionStorage.removeItem(PIN_SESSION_KEY);
  modal.classList.remove("open");
  adminApp.style.display = "none";
  pinOverlay.style.display = "flex";
  pinError.textContent = "";
  pinInput.value = "";
  setTimeout(() => pinInput.focus(), 50);
}

function checkPin() {
  if (pinInput.value === ADMIN_PIN) {
    unlockAdmin();
  } else {
    pinError.textContent = "PIN salah. Coba lagi.";
    pinInput.select();
  }
}

pinSubmit.onclick = checkPin;
pinInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") checkPin();
});
btnLock.onclick = lockAdmin;

const firebaseConfig = {
  apiKey: "AIzaSyDFDyy2hJlIfMCTPJSJpKeBss-UVM7xhHY",
  authDomain: "resto-app-kasir.firebaseapp.com",
  projectId: "resto-app-kasir",
  storageBucket: "resto-app-kasir.firebasestorage.app",
  messagingSenderId: "289404039951",
  appId: "1:289404039951:web:4880bf13cd94d5f71c847a",
  measurementId: "G-KWGSSHTTZW"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const productsCol = collection(db, "products");

const MAIN_GROUPS = ["Makanan", "Take Away", "Minuman", "Disc Monaco KW"];
const SUB_CATEGORIES = {
  "Makanan": [
    "BUBUR AYAM", "NASI BEBEK GRACE", "PAKET", "MIE AYAM", "MIE YAMIN",
    "KWETIAU / BIHUN", "NASI UDUK AYAM", "BASO & PANGSIT REBUS",
    "BUBUR SANTAN", "SATE", "CAKWE - PANGSIT - DIMSUM", "KOPI O + EGG", "KUE BASAH"
  ],
  "Take Away": [
    "BUBUR AYAM", "PAKET", "MIE AYAM", "MIE YAMIN", "KWETIAU / BIHUN",
    "NASI UDUK AYAM", "NASI BEBEK GRACE", "BASO & PANGSIT REBUS"
  ],
  "Minuman": ["MINUMAN"],
  "Disc Monaco KW": [
    "BUBUR AYAM", "MIE / KWETIAU / BIHUN", "BASO / PANGSIT REBUS",
    "NASI UDUK AYAM", "SATE", "CAKWE - PANGSIT - DIMSUM", "BUBUR SANTAN", "MINUMAN"
  ]
};

let allProducts = [];
let selectedGroup = "Makanan";
let selectedSub = null;
let showDupesOnly = false;
let isClearing = false;
let unsubscribeProducts = null;
let currentImageBase64 = "";

const norm = (s) => (s || "").toString().toLowerCase().replace(/\s+/g, " ").trim();
const formatRp = (n) => "Rp " + Number(n || 0).toLocaleString("id-ID");

function escapeHtml(str) {
  return (str ?? "")
    .toString()
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeImageSrc(src) {
  if (!src) return false;
  if (src.startsWith("data:image/")) return true;
  try {
    const parsed = new URL(src, window.location.origin);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function resolveGroup(item) {
  const g = (item.group || item.topGroup || "").toString().trim();
  if (MAIN_GROUPS.includes(g)) return g;
  const cat = (item.category || "").toString().toUpperCase();
  const name = (item.name || "").toString().toUpperCase();
  if (cat.startsWith("TA -") || name.startsWith("TA -") || name.startsWith("TA-") || name.startsWith("TA ")) {
    return "Take Away";
  }
  if (cat === "MINUMAN") return "Minuman";
  return "Makanan";
}

function resolveSub(item) {
  if (item.subCategory) return item.subCategory.toString().toUpperCase().trim();
  return (item.category || "LAINNYA").toString().replace(/^TA\s*-\s*/i, "").trim().toUpperCase() || "LAINNYA";
}

function toStoredCategory(group, sub) {
  const clean = sub.trim().toUpperCase();
  if (group === "Take Away") return clean.startsWith("TA - ") ? clean : `TA - ${clean}`;
  if (clean === "BASO / PANGSIT REBUS") return "BASO & PANGSIT REBUS";
  return clean;
}

function parseVariantOptions(raw) {
  const list = Array.isArray(raw) ? raw : (raw || "").toString().split(",");
  const seen = new Set();
  const result = [];
  list.forEach((v) => {
    const clean = v.toString().replace(/\s+/g, " ").trim();
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  });
  return result;
}

function resolveImageSrc(item) {
  if (item && typeof item.imageBase64 === "string" && item.imageBase64.startsWith("data:image/")) {
    return item.imageBase64;
  }
  const url = item ? (item.imageUrl || item.image || "").toString().trim() : "";
  return isSafeImageSrc(url) ? url : "";
}

function compressFileToBase64(file, maxSize = 600, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Gagal membaca file gambar"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Format gambar tidak valid"));
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxSize) {
          height = Math.round((height * maxSize) / width);
          width = maxSize;
        } else if (height >= width && height > maxSize) {
          width = Math.round((width * maxSize) / height);
          height = maxSize;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function updatePhotoPreview() {
  const preview = document.getElementById("fieldPhotoPreview");
  const placeholder = document.getElementById("fieldPhotoPlaceholder");
  const urlInput = document.getElementById("fieldPhotoUrl").value.trim();
  const rawSrc = currentImageBase64 || urlInput;
  const src = isSafeImageSrc(rawSrc) ? rawSrc : "";

  if (src) {
    preview.src = src;
    preview.style.display = "block";
    placeholder.style.display = "none";
  } else {
    preview.removeAttribute("src");
    preview.style.display = "none";
    placeholder.style.display = "flex";
  }
}

document.getElementById("fieldPhotoFile").onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    currentImageBase64 = await compressFileToBase64(file);
    document.getElementById("fieldPhotoUrl").value = "";
    updatePhotoPreview();
    toast("Foto siap disimpan.", "#16a34a");
  } catch (err) {
    toast(err.message, "#ef4444");
  }
};

document.getElementById("fieldPhotoUrl").oninput = () => {
  if (document.getElementById("fieldPhotoUrl").value.trim()) {
    currentImageBase64 = "";
  }
  updatePhotoPreview();
};

document.getElementById("btnRemovePhoto").onclick = () => {
  currentImageBase64 = "";
  document.getElementById("fieldPhotoFile").value = "";
  document.getElementById("fieldPhotoUrl").value = "";
  updatePhotoPreview();
};

function toast(msg, color = "#1e293b") {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.background = color;
  el.style.display = "block";
  clearTimeout(el._t);
  el._t = setTimeout(() => (el.style.display = "none"), 2500);
}

function getDuplicateIds(items) {
  const map = new Map();
  items.forEach((p) => {
    const key = `${resolveGroup(p)}|${norm(p.name)}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(p.id);
  });
  const dupes = new Set();
  for (const ids of map.values()) {
    if (ids.length > 1) ids.forEach((id) => dupes.add(id));
  }
  return dupes;
}

function renderFilters() {
  const groupTabs = document.getElementById("groupTabs");
  groupTabs.innerHTML = MAIN_GROUPS.map(
    (g) => `<button type="button" class="tab ${g === selectedGroup && !showDupesOnly ? "active" : ""}" data-group="${escapeHtml(g)}">${escapeHtml(g)}</button>`
  ).join("");
  groupTabs.querySelectorAll("button").forEach((btn) => {
    btn.onclick = () => {
      showDupesOnly = false;
      selectedGroup = btn.dataset.group;
      selectedSub = null;
      renderFilters();
      renderTable();
    };
  });

  const subChips = document.getElementById("subChips");
  const subs = SUB_CATEGORIES[selectedGroup] || [];
  subChips.innerHTML =
    `<button type="button" class="chip ${selectedSub === null ? "active" : ""}" data-sub="">Semua Sub</button>` +
    subs.map((s) => `<button type="button" class="chip ${selectedSub === s ? "active" : ""}" data-sub="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join("");
  subChips.querySelectorAll("button").forEach((btn) => {
    btn.onclick = () => {
      selectedSub = btn.dataset.sub || null;
      renderFilters();
      renderTable();
    };
  });
}

function renderTable() {
  const q = norm(document.getElementById("searchInput").value);
  const status = document.getElementById("statusFilter").value;
  const dupeIds = getDuplicateIds(allProducts);

  const btnDupe = document.getElementById("btnToggleDupe");
  btnDupe.textContent = showDupesOnly ? "Kembali ke Semua Menu" : `Cek Duplikat (${dupeIds.size})`;

  const btnClearAll = document.getElementById("btnClearAll");
  btnClearAll.disabled = isClearing || allProducts.length === 0;
  btnClearAll.textContent = isClearing ? "Menghapus..." : "Hapus Semua Menu";

  const filtered = allProducts
    .filter((p) => {
      if (showDupesOnly) return dupeIds.has(p.id);
      const g = resolveGroup(p);
      const s = resolveSub(p);
      if (g !== selectedGroup) return false;
      if (selectedSub && s !== selectedSub) return false;
      const avail = p.isAvailable !== false;
      if (status === "available" && !avail) return false;
      if (status === "out_of_stock" && avail) return false;
      if (q && !norm(p.name).includes(q) && !norm(s).includes(q)) return false;
      return true;
    })
    .sort((a, b) => {
      const sa = resolveSub(a), sb = resolveSub(b);
      if (sa !== sb) return sa.localeCompare(sb);
      const oa = typeof a.sortOrder === "number" ? a.sortOrder : Number.MAX_SAFE_INTEGER;
      const ob = typeof b.sortOrder === "number" ? b.sortOrder : Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;
      return (a.name || "").localeCompare(b.name || "");
    });

  document.getElementById("tableTitle").textContent = showDupesOnly
    ? "Daftar Menu Duplikat (berdasarkan Grup & Nama)"
    : `${selectedGroup}${selectedSub ? " • " + selectedSub : " (Semua Sub)"}`;
  document.getElementById("itemCount").textContent = `${filtered.length} item`;

  const tbody = document.getElementById("menuBody");
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:28px; color:var(--muted);">Tidak ada menu yang cocok.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((p) => {
    const avail = p.isAvailable !== false;
    const sub = resolveSub(p);
    const isDupe = dupeIds.has(p.id);
    const variants = parseVariantOptions(p.variantOptions);
    const hasVar = Boolean(p.hasVariants) && variants.length > 0;
    const imgSrc = resolveImageSrc(p);
    const safeName = escapeHtml(p.name || "-");
    const safeSub = escapeHtml(`${showDupesOnly ? resolveGroup(p) + " • " : ""}${sub}`);
    const safeId = escapeHtml(p.id);

    const badgesHtml = [
      hasVar ? `<span class="badge badge-var">VARIAN: ${escapeHtml(variants.join(" / "))}</span>` : "",
      !avail ? `<span class="badge badge-habis">HABIS</span>` : "",
      isDupe ? `<span class="badge badge-dupe">DUPE</span>` : ""
    ].filter(Boolean).join("");

    return `
      <tr class="${avail ? "" : "habis"}">
        <td>
          <div class="menu-main">
            ${imgSrc ? `<img class="thumb-img" src="${escapeHtml(imgSrc)}" alt="${safeName}" />` : ""}
            <div class="menu-info">
              <div class="menu-name" style="font-weight:700;">${safeName}</div>
              ${badgesHtml ? `<div class="menu-badges">${badgesHtml}</div>` : ""}
            </div>
          </div>
        </td>
        <td class="td-sub"><span class="badge">${safeSub}</span></td>
        <td class="td-price">${formatRp(p.price)}</td>
        <td class="td-stock">
          <label class="switch">
            <input type="checkbox" ${avail ? "checked" : ""} data-toggle="${safeId}" />
            <span class="slider"></span>
          </label>
        </td>
        <td class="td-actions">
          <div class="action-btns">
            <button type="button" class="btn-ghost" data-edit="${safeId}">Edit</button>
            <button type="button" class="btn-danger" data-del="${safeId}">Hapus</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  tbody.querySelectorAll("[data-toggle]").forEach((el) => {
    el.onchange = async () => {
      const id = el.dataset.toggle;
      try {
        await updateDoc(doc(db, "products", id), {
          isAvailable: el.checked,
          updatedBy: "Admin Web",
          updatedAt: serverTimestamp()
        });
        toast(el.checked ? "Menu ditandai TERSEDIA" : "Menu ditandai HABIS", el.checked ? "#16a34a" : "#ef4444");
      } catch (e) {
        toast("Gagal update stok: " + e.message, "#ef4444");
      }
    };
  });

  tbody.querySelectorAll("[data-edit]").forEach((el) => {
    el.onclick = () => openModal(allProducts.find((x) => x.id === el.dataset.edit));
  });

  tbody.querySelectorAll("[data-del]").forEach((el) => {
    el.onclick = async () => {
      const item = allProducts.find((x) => x.id === el.dataset.del);
      if (!item || !confirm(`Yakin ingin menghapus "${item.name}"?`)) return;
      try {
        await deleteDoc(doc(db, "products", item.id));
        toast("Menu dihapus.", "#ef4444");
      } catch (e) {
        toast("Gagal hapus: " + e.message, "#ef4444");
      }
    };
  });
}

document.getElementById("btnClearAll").onclick = async () => {
  if (isClearing || allProducts.length === 0) return;
  const total = allProducts.length;
  if (!confirm(`Yakin ingin MENGHAPUS SEMUA (${total}) menu di Firestore? Tindakan ini tidak bisa dibatalkan.`)) {
    return;
  }
  const typed = prompt('Ketik HAPUS SEMUA untuk mengonfirmasi:');
  if (typed !== "HAPUS SEMUA") {
    toast("Penghapusan dibatalkan.");
    return;
  }

  isClearing = true;
  renderTable();
  try {
    const snap = await getDocs(productsCol);
    let batch = writeBatch(db);
    let ops = 0;
    let deleted = 0;

    for (const d of snap.docs) {
      batch.delete(d.ref);
      ops++;
      deleted++;
      if (ops >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }
    if (ops > 0) {
      await batch.commit();
    }
    toast(`Berhasil menghapus ${deleted} menu dari Firestore.`, "#ef4444");
  } catch (e) {
    toast("Gagal menghapus semua menu: " + e.message, "#ef4444");
  } finally {
    isClearing = false;
    renderTable();
  }
};

const fieldGroup = document.getElementById("fieldGroup");
const fieldSub = document.getElementById("fieldSub");
const fieldHasVariants = document.getElementById("fieldHasVariants");
const variantConfigFields = document.getElementById("variantConfigFields");
const fieldVariantLabel = document.getElementById("fieldVariantLabel");
const fieldVariantOptions = document.getElementById("fieldVariantOptions");

function syncVariantVisibility() {
  variantConfigFields.style.display = fieldHasVariants.checked ? "flex" : "none";
}

fieldHasVariants.onchange = syncVariantVisibility;

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.onclick = () => {
    fieldHasVariants.checked = true;
    syncVariantVisibility();
    fieldVariantLabel.value = btn.dataset.label || "";
    fieldVariantOptions.value = btn.dataset.opts || "";
  };
});

fieldGroup.innerHTML = MAIN_GROUPS.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");
function populateSubs(group, currentSub = "") {
  const subs = SUB_CATEGORIES[group] || [];
  fieldSub.innerHTML = subs.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("");
  if (subs.includes(currentSub)) fieldSub.value = currentSub;
}
fieldGroup.onchange = () => populateSubs(fieldGroup.value);

function openModal(item = null) {
  document.getElementById("editDocId").value = item ? item.id : "";
  document.getElementById("modalTitle").textContent = item ? "Edit Menu" : "Tambah Menu Baru";
  const grp = item ? resolveGroup(item) : selectedGroup;
  fieldGroup.value = grp;
  populateSubs(grp, item ? resolveSub(item) : (selectedSub || ""));
  document.getElementById("fieldName").value = item ? (item.name || "") : "";
  document.getElementById("fieldPrice").value = item ? (item.price || 0) : "";

  const existingVariants = parseVariantOptions(item?.variantOptions);
  const hasVar = Boolean(item?.hasVariants) || existingVariants.length > 0;
  fieldHasVariants.checked = hasVar;
  fieldVariantLabel.value = item?.variantLabel || "Bagian Ayam";
  fieldVariantOptions.value = existingVariants.join(", ");
  syncVariantVisibility();

  const existingUrl = item ? (item.imageUrl || item.image || "").toString() : "";
  const existingBase64 = item && typeof item.imageBase64 === "string" ? item.imageBase64 : "";
  currentImageBase64 = existingBase64;
  document.getElementById("fieldPhotoFile").value = "";
  document.getElementById("fieldPhotoUrl").value = existingBase64 ? "" : existingUrl;
  updatePhotoPreview();

  document.getElementById("fieldAvailable").checked = item ? (item.isAvailable !== false) : true;
  modal.classList.add("open");
}

document.getElementById("btnAdd").onclick = () => openModal(null);
document.getElementById("btnCancel").onclick = () => modal.classList.remove("open");
modal.addEventListener("click", (e) => {
  if (e.target === modal) modal.classList.remove("open");
});

document.getElementById("btnToggleDupe").onclick = () => {
  showDupesOnly = !showDupesOnly;
  renderFilters();
  renderTable();
};
document.getElementById("searchInput").oninput = renderTable;
document.getElementById("statusFilter").onchange = renderTable;

document.getElementById("btnSave").onclick = async () => {
  const id = document.getElementById("editDocId").value;
  const group = fieldGroup.value;
  const subCategory = fieldSub.value;
  const name = document.getElementById("fieldName").value.trim();
  const price = Number(document.getElementById("fieldPrice").value);
  const hasVariants = fieldHasVariants.checked;
  const variantLabel = fieldVariantLabel.value.trim() || "Varian";
  const variantOptions = hasVariants ? parseVariantOptions(fieldVariantOptions.value) : [];
  const imageUrl = document.getElementById("fieldPhotoUrl").value.trim();
  const isAvailable = document.getElementById("fieldAvailable").checked;

  if (!name || !price || price <= 0) {
    toast("Nama dan harga harus diisi dengan benar!", "#ef4444");
    return;
  }

  if (hasVariants && variantOptions.length === 0) {
    toast("Isi minimal 1 pilihan varian (contoh: Ayam Dada, Ayam Paha)!", "#ef4444");
    return;
  }

  if (imageUrl && !isSafeImageSrc(imageUrl)) {
    toast("URL gambar harus diawali http:// atau https://", "#ef4444");
    return;
  }

  const payload = {
    name,
    price,
    group,
    subCategory,
    category: toStoredCategory(group, subCategory),
    hasVariants,
    variantLabel: hasVariants ? variantLabel : "",
    variantOptions,
    imageUrl,
    imageBase64: imageUrl ? "" : currentImageBase64,
    isAvailable,
    updatedBy: "Admin Web",
    updatedAt: serverTimestamp()
  };

  try {
    if (id) {
      await updateDoc(doc(db, "products", id), payload);
      toast("Menu berhasil diperbarui!", "#16a34a");
    } else {
      await addDoc(productsCol, {
        ...payload,
        createdBy: "Admin Web",
        createdAt: serverTimestamp()
      });
      toast("Menu baru ditambahkan!", "#16a34a");
    }
    modal.classList.remove("open");
  } catch (e) {
    toast("Gagal menyimpan: " + e.message, "#ef4444");
  }
};

function startFirestoreListener() {
  if (unsubscribeProducts) return;
  renderFilters();
  unsubscribeProducts = onSnapshot(productsCol, (snapshot) => {
    allProducts = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    document.getElementById("statusText").textContent = `Terhubung • Total ${allProducts.length} menu di Firestore`;
    renderTable();
  }, (error) => {
    document.getElementById("statusText").textContent = "Gagal terhubung ke Firestore";
    document.getElementById("menuBody").innerHTML =
      `<tr><td colspan="5" style="text-align:center; padding:24px; color:var(--red);">Error: ${escapeHtml(error.message)}</td></tr>`;
  });
}

if (sessionStorage.getItem(PIN_SESSION_KEY) === "1") {
  unlockAdmin();
} else {
  lockAdmin();
}