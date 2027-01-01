// --- GANTI DENGAN URL DEPLOY WEB APP APPS SCRIPT BARU ---
const SCRIPT_URL = "https://script.google.com/macros/s/AKfycbyhE3UIdj73pbfJlORsSlwY6gbBnJXkcVWQ9uplK9BYAtEAIhFcb1W-bsd4SeDPfl31/exec";
const SUBMIT_TIMEOUT_MS = 25000;
const CHECK_TIMEOUT_MS = 15000;

// Elemen DOM
const elTanggal = document.getElementById("tanggalJurnal");
const elKelas = document.getElementById("kelas");
const elPengampu = document.getElementById("pengampu");
const elPeriodeBadge = document.getElementById("periode-badge");
const btnLoad = document.getElementById("btnLoad");
const statusBanner = document.getElementById("status-banner");
const toolbarArea = document.getElementById("toolbar-area");
const searchSiswa = document.getElementById("searchSiswa");
const summaryBar = document.getElementById("summary-bar");
const areaList = document.getElementById("student-list-area");
const actionBar = document.getElementById("action-bar");
const btnSubmit = document.getElementById("btnSubmit");

// State Aplikasi
let studentsData = [];
let activeTingkat = "";
let activeIdGuru = "";
let activeNamaGuru = "";
let activeTahunAjaran = "";
let activeSemester = "";
let currentTxId = null;
let isSubmitting = false;
let awaitingVerification = false;
let isAlreadySubmitted = false;
let pendingVerifyContext = null;
let autoVerifyTimer = null;
let activeFormToken = 0;

// --- HELPER ---
function getLocalTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function formatDateIndo(isoStr) {
    const m = String(isoStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(isoStr || "-");
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const days = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
    const dayName = days[new Date(y, mo - 1, d).getDay()];
    return `${dayName}, ${m[3]}/${m[2]}/${m[1]}`;
}

function escapeHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function showBanner(message, type = "info") {
    statusBanner.className = `status-banner ${type}`;
    statusBanner.textContent = message;
    statusBanner.style.display = "block";
}

function hideBanner() {
    statusBanner.style.display = "none";
}

function isUrlReady() {
    return SCRIPT_URL.startsWith("https://script.google.com/");
}

function getDraftStorageKey(tanggal, tingkat, idGuru) {
    return `t2q_tx_${tanggal}_${tingkat}_${idGuru}`;
}

function getOrCreateDraftTxId(tanggal, tingkat, idGuru) {
    const key = getDraftStorageKey(tanggal, tingkat, idGuru);
    try {
        const saved = localStorage.getItem(key);
        if (saved) {
            currentTxId = saved;
            return saved;
        }
    } catch (_) {}

    const newTx = "TX-" + Date.now() + "-" + Math.floor(Math.random() * 10000);
    currentTxId = newTx;
    try {
        localStorage.setItem(key, newTx);
    } catch (_) {}
    return newTx;
}

function clearDraftTxId(tanggal, tingkat, idGuru) {
    const key = getDraftStorageKey(tanggal, tingkat, idGuru);
    try {
        localStorage.removeItem(key);
    } catch (_) {}
    currentTxId = null;
}

function setFilterControlsDisabled(disabled) {
    elTanggal.disabled = disabled;
    elKelas.disabled = disabled;
    btnLoad.disabled = disabled;
    if (disabled) {
        elPengampu.disabled = true;
    } else if (elPengampu.value || elPengampu.options.length > 1) {
        elPengampu.disabled = false;
    }
}

// --- STYLE & KOMPONEN UI KUSTOM (PANEL VERIFIKASI + MODAL) ---
function ensureCustomUiStyles() {
    if (document.getElementById("t2q-custom-ui-styles")) return;
    const style = document.createElement("style");
    style.id = "t2q-custom-ui-styles";
    style.textContent = `
        .t2q-verify-panel {
            display: none;
            width: 100%;
            max-width: 100%;
            box-sizing: border-box;
            margin: 12px 0;
            padding: 12px 14px;
            border-radius: 12px;
            border: 1px solid #f59e0b;
            background: #fffbeb;
            color: #78350f;
            font-size: 0.86rem;
            line-height: 1.48;
            word-wrap: break-word;
            overflow-wrap: anywhere;
            box-shadow: 0 2px 8px rgba(15, 23, 42, 0.05);
        }
        .t2q-verify-panel.warn { border-color: #f59e0b; background: #fffbeb; color: #78350f; }
        .t2q-verify-panel.error { border-color: #ef4444; background: #fef2f2; color: #7f1d1d; }
        .t2q-verify-panel.success { border-color: #22c55e; background: #f0fdf4; color: #14532d; }
        .t2q-verify-panel.info { border-color: #3b82f6; background: #eff6ff; color: #1e3a8a; }

        .t2q-verify-btn {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            margin-top: 9px;
            padding: 8px 13px;
            border: none;
            border-radius: 8px;
            background: #0f172a;
            color: #fff;
            font-size: 0.82rem;
            font-weight: 600;
            cursor: pointer;
            transition: background 0.15s ease;
        }
        .t2q-verify-btn:hover { background: #1e293b; }

        .t2q-modal-backdrop {
            position: fixed;
            inset: 0;
            z-index: 99999;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 16px;
            box-sizing: border-box;
            background: rgba(15, 23, 42, 0.52);
            backdrop-filter: blur(4px);
            -webkit-backdrop-filter: blur(4px);
            opacity: 0;
            transition: opacity 0.18s ease;
        }
        .t2q-modal-backdrop.is-open { opacity: 1; }

        .t2q-modal-card {
            width: 100%;
            max-width: 390px;
            background: #ffffff;
            border-radius: 18px;
            box-shadow: 0 22px 50px rgba(15, 23, 42, 0.28);
            overflow: hidden;
            font-family: inherit;
            color: #0f172a;
            transform: translateY(14px) scale(0.96);
            transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .t2q-modal-backdrop.is-open .t2q-modal-card {
            transform: translateY(0) scale(1);
        }

        .t2q-modal-body {
            padding: 20px 20px 14px;
        }
        .t2q-modal-head {
            display: flex;
            align-items: center;
            gap: 12px;
            margin-bottom: 14px;
        }
        .t2q-modal-icon {
            width: 44px;
            height: 44px;
            border-radius: 13px;
            flex-shrink: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 1.2rem;
        }
        .t2q-modal-icon.primary { background: #e0f2fe; color: #0284c7; }
        .t2q-modal-icon.success { background: #dcfce7; color: #16a34a; }
        .t2q-modal-icon.warn { background: #fef3c7; color: #d97706; }
        .t2q-modal-icon.error { background: #fee2e2; color: #dc2626; }
        .t2q-modal-icon.info { background: #dbeafe; color: #2563eb; }

        .t2q-modal-title {
            margin: 0;
            font-size: 1.04rem;
            font-weight: 700;
            line-height: 1.25;
            color: #0f172a;
        }
        .t2q-modal-subtitle {
            margin: 3px 0 0;
            font-size: 0.81rem;
            color: #64748b;
            line-height: 1.35;
        }
        .t2q-modal-message {
            margin: 0;
            font-size: 0.89rem;
            line-height: 1.5;
            color: #334155;
        }

        .t2q-detail-box {
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 12px;
            padding: 11px 13px;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .t2q-detail-row {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 10px;
            font-size: 0.84rem;
        }
        .t2q-detail-label {
            color: #64748b;
            flex-shrink: 0;
            display: inline-flex;
            align-items: center;
            gap: 6px;
        }
        .t2q-detail-value {
            color: #0f172a;
            font-weight: 600;
            text-align: right;
            line-height: 1.3;
        }

        .t2q-stat-grid {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 7px;
            margin-top: 12px;
        }
        .t2q-stat-box {
            border-radius: 11px;
            padding: 9px 4px;
            text-align: center;
            border: 1px solid #e2e8f0;
            background: #f8fafc;
        }
        .t2q-stat-box.hadir { background: #eff6ff; border-color: #bfdbfe; color: #1d4ed8; }
        .t2q-stat-box.setor { background: #ecfdf5; border-color: #a7f3d0; color: #047857; }
        .t2q-stat-box.absen { background: #fef2f2; border-color: #fecaca; color: #b91c1c; }
        .t2q-stat-num {
            display: block;
            font-size: 1.15rem;
            font-weight: 800;
            line-height: 1.1;
        }
        .t2q-stat-lbl {
            display: block;
            margin-top: 3px;
            font-size: 0.67rem;
            font-weight: 600;
            letter-spacing: 0.02em;
            text-transform: uppercase;
            opacity: 0.88;
        }

        .t2q-modal-actions {
            display: flex;
            gap: 10px;
            padding: 12px 20px 18px;
        }
        .t2q-modal-btn {
            border: none;
            border-radius: 11px;
            padding: 11px 14px;
            font-size: 0.88rem;
            font-weight: 700;
            font-family: inherit;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 7px;
            transition: transform 0.1s ease, filter 0.15s ease, background 0.15s ease;
        }
        .t2q-modal-btn:active { transform: scale(0.98); }
        .t2q-modal-btn:focus-visible {
            outline: 2px solid #38bdf8;
            outline-offset: 2px;
        }
        .t2q-modal-btn.cancel {
            flex: 1;
            background: #f1f5f9;
            color: #334155;
            border: 1px solid #e2e8f0;
        }
        .t2q-modal-btn.cancel:hover { background: #e2e8f0; }
        .t2q-modal-btn.confirm {
            flex: 1.35;
            color: #ffffff;
            background: linear-gradient(135deg, #2563eb 0%, #0284c7 100%);
            box-shadow: 0 6px 16px rgba(2, 132, 199, 0.28);
        }
        .t2q-modal-btn.confirm.success {
            background: linear-gradient(135deg, #16a34a 0%, #059669 100%);
            box-shadow: 0 6px 16px rgba(22, 163, 74, 0.26);
        }
        .t2q-modal-btn.confirm.warn {
            background: linear-gradient(135deg, #d97706 0%, #b45309 100%);
            box-shadow: 0 6px 16px rgba(217, 119, 6, 0.26);
        }
        .t2q-modal-btn.confirm.error {
            background: linear-gradient(135deg, #dc2626 0%, #b91c1c 100%);
            box-shadow: 0 6px 16px rgba(220, 38, 38, 0.26);
        }
        .t2q-modal-btn.confirm:hover { filter: brightness(1.06); }

        @media (max-width: 360px) {
            .t2q-modal-body { padding: 16px 15px 12px; }
            .t2q-modal-actions { padding: 10px 15px 16px; }
            .t2q-stat-grid { gap: 5px; }
            .t2q-stat-lbl { font-size: 0.62rem; }
        }
    `;
    document.head.appendChild(style);
}

function ensureVerifyPanel() {
    ensureCustomUiStyles();
    let panel = document.getElementById("verify-panel");
    if (!panel) {
        panel = document.createElement("div");
        panel.id = "verify-panel";
        panel.className = "t2q-verify-panel";

        // Pastikan masuk ke dalam kartu utama (sejajar dengan statusBanner / search / kartu siswa)
        if (statusBanner && statusBanner.parentNode) {
            statusBanner.parentNode.insertBefore(panel, statusBanner.nextSibling);
        } else if (areaList && areaList.parentNode) {
            areaList.parentNode.insertBefore(panel, areaList);
        } else {
            document.body.appendChild(panel);
        }
    }
    return panel;
}

function showVerifyPanel(htmlContent, tone = "warn", shouldScroll = true) {
    const panel = ensureVerifyPanel();
    panel.className = `t2q-verify-panel ${tone}`;
    panel.innerHTML = htmlContent;
    panel.style.display = "block";
    if (shouldScroll) {
        panel.scrollIntoView({ behavior: "smooth", block: "center" });
    }
}

function hideVerifyPanel() {
    const panel = document.getElementById("verify-panel");
    if (panel) panel.style.display = "none";
}

function openCustomModal({ bodyHtml, actionsHtml, closeValue = false }) {
    ensureCustomUiStyles();
    document.getElementById("t2q-active-modal")?.remove();

    return new Promise((resolve) => {
        const prevOverflow = document.body.style.overflow;
        const backdrop = document.createElement("div");
        backdrop.id = "t2q-active-modal";
        backdrop.className = "t2q-modal-backdrop";
        backdrop.setAttribute("role", "dialog");
        backdrop.setAttribute("aria-modal", "true");
        backdrop.innerHTML = `
            <div class="t2q-modal-card">
                <div class="t2q-modal-body">${bodyHtml}</div>
                <div class="t2q-modal-actions">${actionsHtml}</div>
            </div>`;

        let closed = false;
        const close = (result) => {
            if (closed) return;
            closed = true;
            document.removeEventListener("keydown", onKeyDown);
            backdrop.classList.remove("is-open");
            document.body.style.overflow = prevOverflow;
            setTimeout(() => backdrop.remove(), 180);
            resolve(result);
        };

        const onKeyDown = (e) => {
            if (e.key === "Escape") close(closeValue);
        };

        backdrop.addEventListener("click", (e) => {
            if (e.target === backdrop) close(closeValue);
        });
        backdrop.querySelectorAll("[data-modal-result]").forEach((btn) => {
            btn.addEventListener("click", () => {
                close(btn.dataset.modalResult === "true");
            });
        });

        document.body.appendChild(backdrop);
        document.body.style.overflow = "hidden";
        document.addEventListener("keydown", onKeyDown);
        requestAnimationFrame(() => {
            backdrop.classList.add("is-open");
            backdrop.querySelector("[data-modal-focus]")?.focus();
        });
    });
}

function showConfirmModal({ tanggal, tingkat, pengampu, total, hadir, setor, absen }) {
    const bodyHtml = `
        <div class="t2q-modal-head">
            <div class="t2q-modal-icon primary">
                <i class="fa-solid fa-paper-plane"></i>
            </div>
            <div>
                <h3 class="t2q-modal-title">Konfirmasi Kirim Jurnal</h3>
                <p class="t2q-modal-subtitle">Pastikan ringkasan di bawah sudah sesuai.</p>
            </div>
        </div>
        <div class="t2q-detail-box">
            <div class="t2q-detail-row">
                <span class="t2q-detail-label"><i class="fa-regular fa-calendar"></i> Tanggal</span>
                <span class="t2q-detail-value">${escapeHtml(tanggal)}</span>
            </div>
            <div class="t2q-detail-row">
                <span class="t2q-detail-label"><i class="fa-solid fa-layer-group"></i> Tingkat</span>
                <span class="t2q-detail-value">${escapeHtml(tingkat)}</span>
            </div>
            <div class="t2q-detail-row">
                <span class="t2q-detail-label"><i class="fa-solid fa-chalkboard-user"></i> Pengampu</span>
                <span class="t2q-detail-value">${escapeHtml(pengampu)}</span>
            </div>
        </div>
        <div class="t2q-stat-grid">
            <div class="t2q-stat-box">
                <span class="t2q-stat-num">${total}</span>
                <span class="t2q-stat-lbl">Total</span>
            </div>
            <div class="t2q-stat-box hadir">
                <span class="t2q-stat-num">${hadir}</span>
                <span class="t2q-stat-lbl">Hadir</span>
            </div>
            <div class="t2q-stat-box setor">
                <span class="t2q-stat-num">${setor}</span>
                <span class="t2q-stat-lbl">Setor</span>
            </div>
            <div class="t2q-stat-box absen">
                <span class="t2q-stat-num">${absen}</span>
                <span class="t2q-stat-lbl">Absen</span>
            </div>
        </div>`;

    const actionsHtml = `
        <button type="button" class="t2q-modal-btn cancel" data-modal-result="false">Batal</button>
        <button type="button" class="t2q-modal-btn confirm" data-modal-result="true" data-modal-focus>
            <i class="fa-solid fa-check"></i> Ya, Kirim
        </button>`;

    return openCustomModal({ bodyHtml, actionsHtml, closeValue: false });
}

function showInfoModal({ type = "info", title, message, buttonText = "Mengerti" }) {
    const iconMap = {
        success: "fa-circle-check",
        warn: "fa-triangle-exclamation",
        error: "fa-circle-xmark",
        info: "fa-circle-info"
    };
    const btnTone = type === "success" || type === "warn" || type === "error" ? type : "";
    const bodyHtml = `
        <div class="t2q-modal-head" style="margin-bottom: 10px;">
            <div class="t2q-modal-icon ${type}">
                <i class="fa-solid ${iconMap[type] || iconMap.info}"></i>
            </div>
            <div>
                <h3 class="t2q-modal-title">${escapeHtml(title)}</h3>
            </div>
        </div>
        <p class="t2q-modal-message">${escapeHtml(message)}</p>`;

    const actionsHtml = `
        <button type="button" class="t2q-modal-btn confirm ${btnTone}" style="flex: 1;" data-modal-result="true" data-modal-focus>
            ${escapeHtml(buttonText)}
        </button>`;

    return openCustomModal({ bodyHtml, actionsHtml, closeValue: true });
}

function cancelAutoVerify() {
    if (autoVerifyTimer) {
        clearTimeout(autoVerifyTimer);
        autoVerifyTimer = null;
    }
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = SUBMIT_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        const rawText = await res.text();
        let data;
        try {
            data = JSON.parse(rawText);
        } catch (_) {
            const err = new Error("Respons server tidak lengkap atau terpotong.");
            err.isUncertain = true;
            throw err;
        }
        return { ok: res.ok, data };
    } catch (err) {
        if (err && err.name === "AbortError") {
            const timeoutErr = new Error("Waktu tunggu habis sebelum konfirmasi server diterima.");
            timeoutErr.isUncertain = true;
            throw timeoutErr;
        }
        if (err && err.isUncertain) throw err;
        const netErr = new Error(err && err.message ? err.message : "Koneksi jaringan terputus.");
        netErr.isUncertain = true;
        throw netErr;
    } finally {
        clearTimeout(timer);
    }
}

function resetSubmitButton() {
    btnSubmit.innerHTML = `KIRIM DATA (<span id="count-siswa">${studentsData.length}</span>) SISWA <i class="fa-solid fa-paper-plane"></i>`;
    btnSubmit.style.backgroundColor = "";
    btnSubmit.style.color = "";
    btnSubmit.disabled = false;
    isSubmitting = false;
    awaitingVerification = false;
    isAlreadySubmitted = false;
}

function resetListState(messageHtml = null) {
    activeFormToken++;
    cancelAutoVerify();
    pendingVerifyContext = null;
    hideVerifyPanel();
    studentsData = [];
    activeTingkat = "";
    activeIdGuru = "";
    activeNamaGuru = "";
    currentTxId = null;
    toolbarArea.style.display = "none";
    actionBar.style.display = "none";
    searchSiswa.value = "";
    resetSubmitButton();

    areaList.innerHTML = messageHtml || `
        <div class="empty-state">
            <i class="fa-solid fa-arrow-up"></i>
            <p>Silakan pilih Tingkat Kelas &amp; Pengampu di atas.</p>
        </div>`;
}

// --- INISIALISASI ---
elTanggal.value = getLocalTodayISO();
elTanggal.addEventListener("change", () => {
    if (studentsData.length > 0 && (awaitingVerification || isAlreadySubmitted)) {
        cancelAutoVerify();
        pendingVerifyContext = null;
        hideVerifyPanel();
        resetSubmitButton();
    }
});
loadTingkatList();

// 1. AMBIL DAFTAR TINGKAT & PERIODE DARI MASTER DB
function loadTingkatList() {
    if (!isUrlReady()) {
        elKelas.innerHTML = '<option value="" disabled selected>-- SCRIPT_URL belum diisi --</option>';
        showBanner("Buka file app.js lalu ganti SCRIPT_URL dengan URL hasil Deploy Web App Apps Script.", "error");
        return;
    }

    hideBanner();
    elKelas.innerHTML = '<option value="" disabled selected>⏳ Memuat tingkat...</option>';
    elKelas.disabled = true;

    fetch(`${SCRIPT_URL}?action=getKelas`)
        .then(res => res.json())
        .then(data => {
            if (!data || !Array.isArray(data.tingkatList)) {
                throw new Error((data && data.message) || "Format data tingkat tidak valid.");
            }
            if (data.tingkatList.length === 0) {
                elKelas.innerHTML = '<option value="" disabled selected>-- Data T2Q kosong --</option>';
                showBanner("Belum ada pemetaan siswa di Halaqoh_T2Q.", "info");
                return;
            }

            activeTahunAjaran = data.tahunAjaran || "";
            activeSemester = data.semester || "";
            if (data.periodeLabel && data.periodeLabel !== "-") {
                elPeriodeBadge.textContent = `TA ${data.periodeLabel}`;
                elPeriodeBadge.style.display = "inline-block";
            }

            let html = '<option value="" disabled selected>-- Pilih Tingkat --</option>';
            data.tingkatList.forEach(t => {
                const safeT = escapeHtml(t);
                html += `<option value="${safeT}">Kelas ${safeT}</option>`;
            });
            elKelas.innerHTML = html;
            elKelas.disabled = false;
        })
        .catch(err => {
            console.error(err);
            elKelas.innerHTML = '<option value="" disabled selected>❌ Gagal memuat tingkat</option>';
            showBanner(`Gagal terhubung ke server: ${err.message}`, "error");
        });
}

// 2. AMBIL PENGAMPU (VALUE = id_guru)
elKelas.addEventListener("change", function () {
    hideBanner();
    resetListState();
    btnLoad.style.display = "none";
    elPengampu.innerHTML = '<option value="" disabled selected>⏳ Memuat pengampu...</option>';
    elPengampu.disabled = true;

    fetch(`${SCRIPT_URL}?action=getGuru&tingkat=${encodeURIComponent(this.value)}`)
        .then(res => res.json())
        .then(data => {
            if (!Array.isArray(data)) {
                throw new Error((data && data.message) || "Format data pengampu tidak valid.");
            }
            if (data.length === 0) {
                elPengampu.innerHTML = '<option value="" disabled selected>-- Pengampu Tidak Ditemukan --</option>';
                return;
            }

            let html = '<option value="" disabled selected>-- Pilih Pengampu --</option>';
            data.forEach(g => {
                const safeId = escapeHtml(g.idGuru);
                const safeNama = escapeHtml(g.namaGuru);
                html += `<option value="${safeId}" data-nama="${safeNama}">${safeNama} (${g.jumlahSiswa} siswa)</option>`;
            });
            elPengampu.innerHTML = html;
            elPengampu.disabled = false;
        })
        .catch(err => {
            console.error(err);
            elPengampu.innerHTML = '<option value="" disabled selected>❌ Gagal memuat pengampu</option>';
            showBanner(`Gagal memuat pengampu: ${err.message}`, "error");
        });
});

// 3. AKTIFKAN TOMBOL MUAT
elPengampu.addEventListener("change", () => {
    resetListState(`
        <div class="empty-state">
            <i class="fa-solid fa-users-viewfinder"></i>
            <p>Klik tombol <strong>Tampilkan Daftar Siswa</strong> di atas.</p>
        </div>`);
    btnLoad.style.display = "flex";
});

// 4. AMBIL DAFTAR SISWA & BATAS TERAKHIR
btnLoad.addEventListener("click", () => {
    const tingkat = elKelas.value;
    const idGuru = elPengampu.value;
    const selectedOpt = elPengampu.options[elPengampu.selectedIndex];
    const namaGuru = selectedOpt ? (selectedOpt.dataset.nama || selectedOpt.textContent) : "";
    if (!tingkat || !idGuru) return;

    hideBanner();
    resetListState(`
        <div class="empty-state">
            <i class="fa-solid fa-spinner fa-spin fa-2x" style="color:var(--accent)"></i>
            <p>Mengambil data siswa &amp; batas terakhir...</p>
        </div>`);

    fetch(`${SCRIPT_URL}?action=getSiswa&tingkat=${encodeURIComponent(tingkat)}&idGuru=${encodeURIComponent(idGuru)}`)
        .then(res => res.json())
        .then(list => {
            if (!Array.isArray(list)) {
                throw new Error((list && list.message) || "Format data siswa tidak valid.");
            }
            if (list.length === 0) {
                resetListState('<div class="empty-state" style="color:var(--danger);"><p>Tidak ada siswa aktif di halaqoh ini.</p></div>');
                return;
            }

            studentsData = list;
            activeTingkat = tingkat;
            activeIdGuru = idGuru;
            activeNamaGuru = namaGuru;
            currentTxId = null;

            const warnings = list.filter(s => s.warning);
            if (warnings.length > 0) {
                showBanner(
                    `Perhatian: ${warnings.length} siswa belum terhubung ke kolom id_siswa di sheet Siswa. Mohon rapikan file Master agar nama tampil normal.`,
                    "info"
                );
            }

            renderBulkForm(list);
        })
        .catch(err => {
            console.error(err);
            resetListState('<div class="empty-state" style="color:var(--danger);"><p>Gagal memuat daftar siswa. Cek koneksi lalu coba lagi.</p></div>');
            showBanner(`Gagal memuat siswa: ${err.message}`, "error");
        });
});

// 5. RENDER KARTU SISWA
function renderLastProgress(s) {
    const hasTilawah = s.lastTilawah && s.lastTilawah !== "-";
    const hasTahfidz = s.lastTahfidz && s.lastTahfidz !== "-";
    const hasTarget = s.lastTarget && s.lastTarget !== "-";

    if (!hasTilawah && !hasTahfidz && !hasTarget) {
        return `
            <div class="last-progress-box">
                <div class="last-progress-title">
                    <span><i class="fa-solid fa-clock-rotate-left"></i> Batas Terakhir</span>
                </div>
                <span class="last-empty">Belum ada riwayat setoran sebelumnya.</span>
            </div>`;
    }

    const dateHtml = s.lastTanggal ? `<span class="last-date">${escapeHtml(s.lastTanggal)}</span>` : "";
    return `
        <div class="last-progress-box">
            <div class="last-progress-title">
                <span><i class="fa-solid fa-clock-rotate-left"></i> Batas Terakhir</span>
                ${dateHtml}
            </div>
            <div class="last-progress-grid">
                <div><span class="last-label">Tilawah:</span> ${escapeHtml(hasTilawah ? s.lastTilawah : "-")}</div>
                <div><span class="last-label">Tahfidz:</span> ${escapeHtml(hasTahfidz ? s.lastTahfidz : "-")}</div>
                <div class="full-row"><span class="last-label">Target sebelumnya:</span> ${escapeHtml(hasTarget ? s.lastTarget : "-")}</div>
            </div>
        </div>`;
}

function renderBulkForm(list) {
    let html = "";
    list.forEach((s, i) => {
        const safeName = escapeHtml(s.namaSiswa);
        const safeId = escapeHtml(s.idSiswa);
        const safeKelas = escapeHtml(s.namaKelas || s.idKelas);
        const warnBadge = s.warning
            ? `<span class="warn-badge"><i class="fa-solid fa-triangle-exclamation"></i> Cek Master</span>`
            : "";
        const copyTargetBtn = (s.lastTarget && s.lastTarget !== "-")
            ? `<button type="button" class="btn-copy-target" data-role="use-target" data-index="${i}">Pakai target</button>`
            : "";

        html += `
        <div class="student-card" id="card-${i}" data-index="${i}">
            <div class="student-header">
                <div class="student-info">
                    <div class="student-name">
                        <i class="fa-solid fa-user-graduate" style="color:var(--accent); margin-right:5px;"></i>${safeName}
                    </div>
                    <div class="badge-row">
                        <span class="id-badge"><i class="fa-solid fa-id-badge"></i> ${safeId}</span>
                        <span class="kelas-badge"><i class="fa-solid fa-door-open"></i> ${safeKelas}</span>
                        ${warnBadge}
                    </div>
                </div>
                <div class="hadir-wrapper">
                    <select id="hadir-${i}" class="mini-select hadir-select" data-role="hadir" data-index="${i}">
                        <option value="Hadir">✅ Hadir</option>
                        <option value="Sakit">🤒 Sakit</option>
                        <option value="Izin">📩 Izin</option>
                        <option value="Alpha">❌ Alpha</option>
                    </select>
                </div>
            </div>

            ${renderLastProgress(s)}

            <div id="row-setor-${i}" class="input-group" style="margin-bottom: 0;">
                <label for="statusSetor-${i}" style="color:var(--accent);">Status Setoran Hari Ini?</label>
                <select id="statusSetor-${i}" class="mini-select setor-select" data-role="setor" data-index="${i}">
                    <option value="Tidak Setor">Tidak Setor</option>
                    <option value="Setor">🎯 YA, SETOR HAFALAN</option>
                </select>
            </div>

            <div id="details-${i}" class="hidden-details">
                <div class="badge-tahsin"><i class="fa-solid fa-book-open"></i> PROGRES TAHSIN</div>
                <div class="input-group">
                    <label for="tilawah-${i}">
                        <span>Batas Tilawah (Juz/Hal)</span>
                        <span class="optional-mark">Opsional</span>
                    </label>
                    <div class="input-wrapper">
                        <i class="fa-solid fa-bookmark"></i>
                        <input type="text" id="tilawah-${i}" class="mini-input" placeholder="Boleh dikosongkan...">
                    </div>
                </div>

                <div class="badge-tahfidz"><i class="fa-solid fa-book-quran"></i> PROGRES TAHFIDZ</div>
                <div class="input-group">
                    <label for="tahfidz-${i}">
                        <span>Batas Tahfidz (Surat &amp; Ayat) <span class="required-mark">*</span></span>
                        ${copyTargetBtn}
                    </label>
                    <div class="input-wrapper">
                        <i class="fa-solid fa-pen-nib"></i>
                        <input type="text" id="tahfidz-${i}" class="mini-input" data-role="tahfidz" data-index="${i}" placeholder="Wajib diisi jika setor...">
                    </div>
                </div>

                <div class="input-group" style="margin-bottom: 0;">
                    <label for="target-${i}">
                        <span>Target Berikutnya</span>
                        <span class="optional-mark">Opsional</span>
                    </label>
                    <div class="input-wrapper">
                        <i class="fa-solid fa-award"></i>
                        <input type="text" id="target-${i}" class="mini-input" placeholder="Target pertemuan berikutnya...">
                    </div>
                </div>
            </div>
        </div>`;
    });

    areaList.innerHTML = html;
    toolbarArea.style.display = "flex";
    actionBar.style.display = "flex";
    resetSubmitButton();
    updateSummary();
    window.scrollBy({ top: 180, behavior: "smooth" });
}

// 6. INTERAKSI KARTU (EVENT DELEGATION)
areaList.addEventListener("change", (e) => {
    const role = e.target.dataset.role;
    const i = Number(e.target.dataset.index);
    if (Number.isNaN(i)) return;
    if (role === "hadir") handleHadirChange(i);
    if (role === "setor") handleSetorChange(i);
});

areaList.addEventListener("input", (e) => {
    if (e.target.dataset.role === "tahfidz") {
        e.target.classList.remove("input-error");
    }
});

areaList.addEventListener("click", (e) => {
    const btn = e.target.closest('[data-role="use-target"]');
    if (!btn) return;
    const i = Number(btn.dataset.index);
    const input = document.getElementById(`tahfidz-${i}`);
    if (input && studentsData[i]?.lastTarget && studentsData[i].lastTarget !== "-") {
        input.value = studentsData[i].lastTarget;
        input.classList.remove("input-error");
        input.focus();
    }
});

function handleHadirChange(i) {
    const val = document.getElementById(`hadir-${i}`).value;
    const card = document.getElementById(`card-${i}`);
    const rowSetor = document.getElementById(`row-setor-${i}`);
    const selectSetor = document.getElementById(`statusSetor-${i}`);

    if (val !== "Hadir") {
        card.classList.add("absent");
        rowSetor.style.display = "none";
        selectSetor.value = "Tidak Setor";
        handleSetorChange(i);
    } else {
        card.classList.remove("absent");
        rowSetor.style.display = "block";
        updateSummary();
    }
}

function handleSetorChange(i) {
    const val = document.getElementById(`statusSetor-${i}`).value;
    const details = document.getElementById(`details-${i}`);
    const card = document.getElementById(`card-${i}`);
    const tahfidzInput = document.getElementById(`tahfidz-${i}`);

    if (val === "Setor") {
        details.classList.add("show-details");
        card.classList.add("active-setor");
    } else {
        details.classList.remove("show-details");
        card.classList.remove("active-setor");
        document.getElementById(`tilawah-${i}`).value = "";
        tahfidzInput.value = "";
        tahfidzInput.classList.remove("input-error");
        document.getElementById(`target-${i}`).value = "";
    }
    updateSummary();
}

function updateSummary() {
    let hadir = 0, setor = 0, absen = 0;
    studentsData.forEach((_, i) => {
        const h = document.getElementById(`hadir-${i}`)?.value;
        const st = document.getElementById(`statusSetor-${i}`)?.value;
        if (h === "Hadir") {
            hadir++;
            if (st === "Setor") setor++;
        } else {
            absen++;
        }
    });

    summaryBar.innerHTML = `
        <span class="summary-chip">Total: ${studentsData.length}</span>
        <span class="summary-chip hadir">Hadir: ${hadir}</span>
        <span class="summary-chip setor">Setor: ${setor}</span>
        <span class="summary-chip absen">Tidak Hadir: ${absen}</span>`;
}

// 7. FILTER PENCARIAN NAMA / ID / KELAS
searchSiswa.addEventListener("input", () => {
    const q = searchSiswa.value.trim().toLowerCase();
    studentsData.forEach((s, i) => {
        const card = document.getElementById(`card-${i}`);
        if (!card) return;
        const match = !q
            || String(s.namaSiswa).toLowerCase().includes(q)
            || String(s.idSiswa).toLowerCase().includes(q)
            || String(s.namaKelas || s.idKelas).toLowerCase().includes(q);
        card.style.display = match ? "block" : "none";
    });
});

// 8. VERIFIKASI STATUS KE SERVER (JUJUR & ANTI-DUPLIKAT)
async function checkSubmissionOnServer(ctx, token, isAuto = false) {
    if (!ctx || token !== activeFormToken) return;

    const verifyBtnHtml = `
        <div>
            <button type="button" id="btnVerifyServer" class="t2q-verify-btn">
                <i class="fa-solid fa-magnifying-glass"></i> Cek Status di Server
            </button>
        </div>`;

    if (!isAuto) {
        showVerifyPanel(`<strong><i class="fa-solid fa-spinner fa-spin"></i> Sedang mengecek data di server...</strong>`, "info", false);
    }

    const url =
        `${SCRIPT_URL}?action=checkSubmission` +
        `&txId=${encodeURIComponent(ctx.txId)}` +
        `&tanggal=${encodeURIComponent(ctx.tanggal)}` +
        `&tingkat=${encodeURIComponent(ctx.tingkat)}` +
        `&idGuru=${encodeURIComponent(ctx.idGuru)}`;

    try {
        const { data } = await fetchJsonWithTimeout(url, { method: "GET" }, CHECK_TIMEOUT_MS);
        if (token !== activeFormToken) return;

        if (data && data.status === "found") {
            clearDraftTxId(ctx.tanggal, ctx.tingkat, ctx.idGuru);
            pendingVerifyContext = null;
            awaitingVerification = false;
            isAlreadySubmitted = true;

            btnSubmit.innerHTML = '<i class="fa-solid fa-check-circle"></i> DATA SUDAH TERSIMPAN!';
            btnSubmit.style.backgroundColor = "var(--success)";
            btnSubmit.style.color = "#fff";
            btnSubmit.disabled = true;

            showVerifyPanel(
                `<strong><i class="fa-solid fa-circle-check"></i> Terkonfirmasi tersimpan di server!</strong><br>${escapeHtml(data.message || "Data tidak dikirim ganda.")}`,
                "success",
                true
            );
        } else if (data && data.status === "not_found") {
            awaitingVerification = false;
            isAlreadySubmitted = false;
            pendingVerifyContext = null;

            btnSubmit.innerHTML = '<i class="fa-solid fa-rotate-right"></i> KIRIM ULANG (AMAN)';
            btnSubmit.style.backgroundColor = "var(--warning)";
            btnSubmit.style.color = "#000";
            btnSubmit.disabled = false;

            showVerifyPanel(
                `<strong><i class="fa-solid fa-circle-info"></i> Belum tercatat di server.</strong><br>${escapeHtml(data.message || "Aman untuk dikirim ulang.")}`,
                "info",
                true
            );
        } else {
            throw new Error("Format respons cek status tidak dikenal.");
        }
    } catch (err) {
        if (token !== activeFormToken) return;
        console.warn("Cek status gagal:", err);
        btnSubmit.innerHTML = '<i class="fa-solid fa-lock"></i> MENUNGGU CEK STATUS';
        btnSubmit.style.backgroundColor = "#64748b";
        btnSubmit.style.color = "#fff";
        btnSubmit.disabled = true;

        showVerifyPanel(
            `<strong><i class="fa-solid fa-triangle-exclamation"></i> Status belum bisa dipastikan.</strong><br>` +
            `Koneksi masih bermasalah (${escapeHtml(err.message)}). Data Anda <strong>mungkin sudah masuk</strong>. ` +
            `Jangan kirim ulang dulu; cek status lagi saat sinyal stabil.${verifyBtnHtml}`,
            "warn",
            true
        );
        document.getElementById("btnVerifyServer")?.addEventListener("click", () => {
            checkSubmissionOnServer(ctx, token, false);
        });
    }
}

// 9. KIRIM DATA
btnSubmit.addEventListener("click", submitData);

async function submitData() {
    if (isSubmitting || awaitingVerification || isAlreadySubmitted) return;
    if (!activeTingkat || !activeIdGuru || studentsData.length === 0) {
        await showInfoModal({
            type: "warn",
            title: "Daftar Siswa Kosong",
            message: "Silakan pilih tingkat dan pengampu, lalu tampilkan daftar siswa terlebih dahulu."
        });
        return;
    }

    const tanggal = elTanggal.value;
    if (!tanggal) {
        await showInfoModal({
            type: "warn",
            title: "Tanggal Belum Dipilih",
            message: "Mohon pilih Tanggal Jurnal terlebih dahulu sebelum mengirim."
        });
        elTanggal.focus();
        return;
    }

    const items = [];
    let firstErrorInput = null;
    let firstErrorCard = null;
    let firstErrorMsg = null;
    let totalHadir = 0, totalSetor = 0, totalAbsen = 0;

    studentsData.forEach((s, i) => {
        const hadir = document.getElementById(`hadir-${i}`).value;
        let setor = document.getElementById(`statusSetor-${i}`).value;
        let dTilawah = "-", dTahfidz = "-", dTarget = "-";

        if (hadir !== "Hadir") {
            setor = "-";
            totalAbsen++;
        } else {
            totalHadir++;
            if (setor === "Setor") {
                totalSetor++;
                dTilawah = document.getElementById(`tilawah-${i}`).value.trim() || "-";
                dTahfidz = document.getElementById(`tahfidz-${i}`).value.trim();
                dTarget = document.getElementById(`target-${i}`).value.trim() || "-";

                if (!dTahfidz) {
                    const inputEl = document.getElementById(`tahfidz-${i}`);
                    inputEl.classList.add("input-error");
                    if (!firstErrorInput) {
                        firstErrorInput = inputEl;
                        firstErrorCard = document.getElementById(`card-${i}`);
                        firstErrorMsg = `Mohon isi Batas Tahfidz untuk ${s.namaSiswa} (${s.idSiswa}).`;
                    }
                }
            }
        }

        items.push({
            idSiswa: s.idSiswa,
            namaSiswa: s.namaSiswa,
            idKelas: s.idKelas,
            kehadiran: hadir,
            statusSetor: setor,
            batasTilawah: dTilawah,
            batasTahfidz: dTahfidz || "-",
            target: dTarget
        });
    });

    if (firstErrorMsg) {
        if (firstErrorCard) {
            searchSiswa.value = "";
            searchSiswa.dispatchEvent(new Event("input"));
            firstErrorCard.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        await showInfoModal({
            type: "warn",
            title: "Isian Belum Lengkap",
            message: firstErrorMsg,
            buttonText: "Lengkapi Sekarang"
        });
        setTimeout(() => firstErrorInput?.focus(), 120);
        return;
    }

    const confirmed = await showConfirmModal({
        tanggal: formatDateIndo(tanggal),
        tingkat: `Kelas ${activeTingkat}`,
        pengampu: activeNamaGuru,
        total: items.length,
        hadir: totalHadir,
        setor: totalSetor,
        absen: totalAbsen
    });
    if (!confirmed) return;

    const reqTanggal = tanggal;
    const reqTingkat = activeTingkat;
    const reqIdGuru = activeIdGuru;
    const reqTxId = getOrCreateDraftTxId(reqTanggal, reqTingkat, reqIdGuru);
    const reqToken = activeFormToken;

    cancelAutoVerify();
    hideVerifyPanel();
    isSubmitting = true;
    setFilterControlsDisabled(true);
    btnSubmit.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> PROSES MENGIRIM...';
    btnSubmit.style.backgroundColor = "var(--warning)";
    btnSubmit.style.color = "#000";
    btnSubmit.disabled = true;

    const payload = {
        txId: reqTxId,
        tanggalJurnal: reqTanggal,
        tingkat: reqTingkat,
        idGuru: reqIdGuru,
        pengampuSnapshot: activeNamaGuru,
        tahunAjaran: activeTahunAjaran,
        semester: activeSemester,
        items: items
    };

    try {
        const { data } = await fetchJsonWithTimeout(
            `${SCRIPT_URL}?txId=${encodeURIComponent(reqTxId)}`,
            { method: "POST", body: JSON.stringify(payload) },
            SUBMIT_TIMEOUT_MS
        );

        if (reqToken !== activeFormToken) return;
        isSubmitting = false;
        setFilterControlsDisabled(false);

        if (data && data.status === "success") {
            clearDraftTxId(reqTanggal, reqTingkat, reqIdGuru);
            isAlreadySubmitted = true;
            btnSubmit.innerHTML = '<i class="fa-solid fa-check-circle"></i> DATA BERHASIL TERKIRIM!';
            btnSubmit.style.backgroundColor = "var(--success)";
            btnSubmit.style.color = "#fff";
            btnSubmit.disabled = true;

            await showInfoModal({
                type: data.duplicate ? "info" : "success",
                title: data.duplicate ? "Sudah Tersimpan Sebelumnya" : "Jurnal Berhasil Terkirim",
                message: data.message || "Data berhasil masuk ke sistem.",
                buttonText: "Selesai"
            });
            window.location.reload();
            return;
        }

        if (data && data.code === "ALREADY_SUBMITTED") {
            clearDraftTxId(reqTanggal, reqTingkat, reqIdGuru);
            isAlreadySubmitted = true;
            btnSubmit.innerHTML = '<i class="fa-solid fa-circle-check"></i> SUDAH TERSIMPAN';
            btnSubmit.style.backgroundColor = "#0284c7";
            btnSubmit.style.color = "#fff";
            btnSubmit.disabled = true;

            showVerifyPanel(
                `<strong><i class="fa-solid fa-circle-info"></i> Jurnal sudah pernah masuk (tidak dikirim ganda).</strong><br>${escapeHtml(data.message)}`,
                "warn",
                true
            );
            await showInfoModal({
                type: "info",
                title: "Jurnal Sudah Tersimpan",
                message: data.message || "Jurnal untuk sesi ini sudah pernah tercatat. Tidak dikirim ganda.",
                buttonText: "Mengerti"
            });
            return;
        }

        // Server secara eksplisit menolak (data PASTI belum tersimpan)
        btnSubmit.innerHTML = '<i class="fa-solid fa-rotate-right"></i> KIRIM ULANG';
        btnSubmit.style.backgroundColor = "var(--danger)";
        btnSubmit.style.color = "#fff";
        btnSubmit.disabled = false;

        showVerifyPanel(
            `<strong><i class="fa-solid fa-circle-xmark"></i> Data belum tersimpan.</strong><br>${escapeHtml((data && data.message) || "Server menolak kiriman data.")}`,
            "error",
            true
        );
        await showInfoModal({
            type: "error",
            title: "Data Belum Tersimpan",
            message: (data && data.message) || "Server menolak kiriman data. Silakan periksa isian lalu kirim ulang.",
            buttonText: "Periksa"
        });
    } catch (err) {
        if (reqToken !== activeFormToken) return;
        console.error(err);
        isSubmitting = false;
        awaitingVerification = true;
        setFilterControlsDisabled(false);

        pendingVerifyContext = {
            txId: reqTxId,
            tanggal: reqTanggal,
            tingkat: reqTingkat,
            idGuru: reqIdGuru
        };

        btnSubmit.innerHTML = '<i class="fa-solid fa-lock"></i> MENUNGGU CEK STATUS...';
        btnSubmit.style.backgroundColor = "#64748b";
        btnSubmit.style.color = "#fff";
        btnSubmit.disabled = true;

        showVerifyPanel(
            `<strong><i class="fa-solid fa-triangle-exclamation"></i> Koneksi terputus sebelum konfirmasi server diterima.</strong><br>` +
            `Data Anda <strong>mungkin sudah tersimpan</strong> di spreadsheet. Sistem sedang mengecek status otomatis...` +
            `<div><button type="button" id="btnVerifyServer" class="t2q-verify-btn">` +
            `<i class="fa-solid fa-magnifying-glass"></i> Cek Status di Server</button></div>`,
            "warn",
            true
        );
        document.getElementById("btnVerifyServer")?.addEventListener("click", () => {
            cancelAutoVerify();
            checkSubmissionOnServer(pendingVerifyContext, reqToken, false);
        });

        autoVerifyTimer = setTimeout(() => {
            autoVerifyTimer = null;
            checkSubmissionOnServer(pendingVerifyContext, reqToken, true);
        }, 2000);
    }
}
