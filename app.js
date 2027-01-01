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

function ensureVerifyPanel() {
    let panel = document.getElementById("verify-panel");
    if (!panel) {
        panel = document.createElement("div");
        panel.id = "verify-panel";
        panel.style.cssText = [
            "display:none",
            "width:100%",
            "box-sizing:border-box",
            "margin:12px 0",
            "padding:12px 14px",
            "border-radius:10px",
            "font-size:0.9rem",
            "line-height:1.45",
            "border:1px solid #f59e0b",
            "background:#fffbeb",
            "color:#78350f"
        ].join(";");
        actionBar.parentNode.insertBefore(panel, actionBar);
    }
    return panel;
}

function showVerifyPanel(htmlContent, tone = "warn") {
    const panel = ensureVerifyPanel();
    const styles = {
        warn: { border: "#f59e0b", bg: "#fffbeb", color: "#78350f" },
        error: { border: "#ef4444", bg: "#fef2f2", color: "#7f1d1d" },
        success: { border: "#22c55e", bg: "#f0fdf4", color: "#14532d" },
        info: { border: "#3b82f6", bg: "#eff6ff", color: "#1e3a8a" }
    };
    const st = styles[tone] || styles.warn;
    panel.style.borderColor = st.border;
    panel.style.background = st.bg;
    panel.style.color = st.color;
    panel.innerHTML = htmlContent;
    panel.style.display = "block";
    panel.scrollIntoView({ behavior: "smooth", block: "center" });
}

function hideVerifyPanel() {
    const panel = document.getElementById("verify-panel");
    if (panel) panel.style.display = "none";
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
        <button type="button" id="btnVerifyServer" style="margin-top:8px; padding:8px 12px; border:none; border-radius:8px; background:#0f172a; color:#fff; font-weight:600; cursor:pointer;">
            <i class="fa-solid fa-magnifying-glass"></i> Cek Status di Server
        </button>`;

    if (!isAuto) {
        showVerifyPanel(`<strong><i class="fa-solid fa-spinner fa-spin"></i> Sedang mengecek data di server...</strong>`, "info");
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
                `<strong>✅ Terkonfirmasi tersimpan di server!</strong><br>${escapeHtml(data.message || "Data tidak dikirim ganda.")}`,
                "success"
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
                `<strong>ℹ️ Belum tercatat di server.</strong><br>${escapeHtml(data.message || "Aman untuk dikirim ulang.")}`,
                "info"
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
            `<strong>⚠️ Status belum bisa dipastikan.</strong><br>` +
            `Koneksi masih bermasalah (${escapeHtml(err.message)}). Data Anda <strong>mungkin sudah masuk</strong>. ` +
            `Jangan kirim ulang dulu; cek status lagi saat sinyal stabil.${verifyBtnHtml}`,
            "warn"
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
        alert("Silakan tampilkan daftar siswa terlebih dahulu.");
        return;
    }

    const tanggal = elTanggal.value;
    if (!tanggal) {
        alert("Mohon pilih Tanggal Jurnal terlebih dahulu.");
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
                        firstErrorMsg = `Mohon isi Batas Tahfidz untuk ${s.namaSiswa} (${s.idSiswa})`;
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
        setTimeout(() => firstErrorInput?.focus(), 250);
        alert("⚠️ " + firstErrorMsg);
        return;
    }

    const confirmText =
        `Yakin kirim jurnal T2Q?\n\n` +
        `Tanggal: ${tanggal}\n` +
        `Tingkat: Kelas ${activeTingkat}\n` +
        `Pengampu: ${activeNamaGuru}\n` +
        `Total: ${items.length} siswa (Hadir: ${totalHadir}, Setor: ${totalSetor}, Tidak Hadir: ${totalAbsen})`;

    if (!confirm(confirmText)) return;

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

            const msg = data.duplicate
                ? `ℹ️ ${data.message || "Data ini sudah tersimpan sebelumnya (tidak dikirim ganda)."}`
                : `✅ SUKSES! ${data.message || "Data berhasil masuk ke sistem."}`;
            alert(msg);
            setTimeout(() => window.location.reload(), 1200);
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
                `<strong>ℹ️ Jurnal sudah pernah masuk (tidak dikirim ganda).</strong><br>${escapeHtml(data.message)}`,
                "warn"
            );
            return;
        }

        // Server secara eksplisit menolak (data PASTI belum tersimpan)
        btnSubmit.innerHTML = '<i class="fa-solid fa-rotate-right"></i> KIRIM ULANG';
        btnSubmit.style.backgroundColor = "var(--danger)";
        btnSubmit.style.color = "#fff";
        btnSubmit.disabled = false;

        showVerifyPanel(
            `<strong>❌ Data belum tersimpan.</strong><br>${escapeHtml((data && data.message) || "Server menolak kiriman data.")}`,
            "error"
        );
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
            `<strong>⚠️ Koneksi terputus sebelum konfirmasi server diterima.</strong><br>` +
            `Data Anda <strong>mungkin sudah tersimpan</strong> di spreadsheet. Sistem sedang mengecek status otomatis...<br>` +
            `<button type="button" id="btnVerifyServer" style="margin-top:8px; padding:8px 12px; border:none; border-radius:8px; background:#0f172a; color:#fff; font-weight:600; cursor:pointer;">` +
            `<i class="fa-solid fa-magnifying-glass"></i> Cek Status di Server</button>`,
            "warn"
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
