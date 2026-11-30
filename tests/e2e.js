// Uji ujung-ke-ujung: daftar → approve → scan offline → sinkron → hasil. Jalankan: npm test
const { chromium, devices } = require("playwright");
const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const QRCode = require("qrcode");

const PORT = 3911;
const BASE = `http://localhost:${PORT}`;
const DATA = fs.mkdtempSync("/tmp/rpk-e2e-");
const SHOTS = path.join(__dirname, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (ok, msg) => { results.push([!!ok, msg]); console.log(`${ok ? "✓" : "✗"} ${msg}`); };
const errors = [];
const watch = (page, label) => {
  page.on("pageerror", (e) => errors.push(`${label}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|net::ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(m.text())) errors.push(`${label}: ${m.text()}`); });
};

async function api(method, url, body, cookie) {
  const res = await fetch(BASE + url, { method, headers: { "Content-Type": "application/json", "X-RPK": "1", ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null), headers: res.headers };
}

(async () => {
  const server = spawn("node", [process.env.E2E_SERVER || "server/start.js"], { cwd: path.join(__dirname, ".."), env: { ...process.env, PORT, DATA_DIR: DATA, ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "panitia-rahasia" }, stdio: "inherit" });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE + "/api/ping")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  const browser = await chromium.launch();
  try {
    // ---------- Persiapan data oleh admin (lewat UI) ----------
    const adminCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const admin = await adminCtx.newPage(); watch(admin, "admin");
    await admin.goto(BASE + "/admin/");
    check(/\/admin\/login\.html/.test(admin.url()), "Membuka dashboard tanpa login diarahkan ke halaman login terpisah");
    await admin.fill("#lgUser", "admin"); await admin.fill("#lgPass", "salah-password"); await admin.click("#lgBtn");
    await admin.waitForSelector("#lgErr:not([hidden])");
    check(/salah/.test(await admin.textContent("#lgErr")), "Password salah ditolak dengan pesan jelas");
    await admin.fill("#lgPass", "panitia-rahasia"); await admin.click("#lgBtn");
    await admin.waitForURL(/\/admin\/$/);
    await admin.waitForSelector("#app:not([hidden])");
    check(true, "Admin login di halaman terpisah lalu masuk ke dashboard");
    await admin.goto(BASE + "/admin/#gereja");
    await admin.waitForSelector("#addC");
    check(!(await admin.$("#cAdd")), "Halaman gereja tanpa form terbuka; tambah lewat tombol");
    await admin.click("#addC"); await admin.waitForSelector("dialog[open] #cAdd");
    check(await admin.locator("#cAdd [name=name]").isVisible() && await admin.locator("#cAdd textarea").isHidden(), "Tombol Tambah gereja membuka modal, bawaan '1 gereja'");
    await admin.fill("#cAdd [name=name]", "GKII Jemaat Sungai Raya"); await admin.fill("#cAdd [name=city]", "Kubu Raya");
    await admin.click("#cBtn"); await admin.waitForSelector("#toast:has-text(\"Gereja ditambahkan\")");
    await admin.waitForSelector("dialog[open]", { state: "detached" }).catch(() => {});
    await admin.click("#addC"); await admin.waitForSelector("dialog[open] #cAdd");
    await admin.check("#cAdd [name=cmode][value=bulk]", { force: true });
    check(await admin.locator("#cAdd textarea").isVisible() && await admin.locator("#cAdd [name=name]").isHidden(), "Pilih 'Banyak gereja': form di modal berganti jadi kotak tempel");
    await admin.fill("#cAdd textarea", "GKII Jemaat Sungai Raya, Kubu Raya\nGPdI Siloam, Pontianak\nGBI Rock Singkawang, Singkawang\nGKE Imanuel, Ketapang\nHKBP Pontianak, Pontianak\nGPIB Maranatha, Pontianak");
    await admin.click("#cBtn");
    await admin.waitForFunction(() => /5 ditambahkan, 1 dilewati/.test(document.querySelector("#toast").textContent));
    await admin.waitForSelector("#cTable tbody tr");
    check(await admin.locator("#cTable tbody tr").count() === 6, "Admin menambah 1 gereja lalu menempel banyak sekaligus (yang sudah ada dilewati)");
    await admin.fill("#cQ", "pontianak");
    check(await admin.locator("#cTable tbody tr").count() === 3 && /3 dari 6/.test(await admin.textContent("#cCount")), "Pencarian di tabel gereja (nama/kota) menyaring hasil");
    await admin.fill("#cQ", "");
    const cookie = (await adminCtx.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");

    await admin.goto(BASE + "/admin/#jadwal");
    const addSession = async (title, kind, day, start, speaker = "", topic = "") => {
      await admin.click("#newS");
      await admin.fill("#sf [name=title]", title); await admin.selectOption("#sf [name=kind]", kind);
      if (speaker) await admin.fill("#sf [name=speaker]", speaker); if (topic) await admin.fill("#sf [name=topic]", topic);
      await admin.fill("#sf [name=day]", String(day)); await admin.fill("#sf [name=starts_at]", start);
      await admin.click("#sf button.primary"); await admin.waitForSelector("dialog[open]", { state: "detached" }).catch(() => {});
      await admin.waitForTimeout(300);
    };
    await addSession("Registrasi ulang", "checkin", 1, "08:00");
    await addSession("Seminar 1: Identitas", "seminar", 1, "10:00", "Ev. Maria Tan", "Identitas di dalam Kristus");
    await addSession("Seminar 2: Panggilan", "seminar", 2, "09:00");
    check((await api("GET", "/api/admin/sessions", null, cookie)).data.length === 3, "Admin membuat 3 sesi lewat form");

    check((await api("GET", "/api/admin/settings", null, cookie)).data.fee_per_person === 55000, "Uang pendaftaran bawaan Rp55.000");
    await api("PUT", "/api/admin/settings", { bank_name: "BRI", bank_account: "0123 4567 8901 234", bank_holder: "Panitia PPD Antiokhia", committee_whatsapp: "0812-0000-1111" }, cookie);
    check((await api("PUT", "/api/admin/settings", { bank_account: "abc123" }, cookie)).status === 400 && (await api("PUT", "/api/admin/settings", { committee_whatsapp: "12" }, cookie)).status === 400, "Nomor rekening & WhatsApp panitia divalidasi");
    await admin.goto(BASE + "/admin/#konten");
    await admin.fill("[name=contact]", "Panitia · 0812-0000-0000");
    await admin.click("#setF button.primary");
    await admin.waitForSelector("#toast:has-text(\"Konten disimpan\")");
    // contoh file: foto pembicara + lagu kecil + lagu besar (> 4 MB, harus dikecilkan di browser)
    const FX = path.join(DATA, "fx"); fs.mkdirSync(FX, { recursive: true });
    const ff = (args) => require("child_process").execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args]);
    ff(["-f", "lavfi", "-i", "testsrc=size=640x800:rate=1", "-frames:v", "1", path.join(FX, "pembicara.jpg")]);
    ff(["-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-ac", "2", "-b:a", "128k", path.join(FX, "kecil.mp3")]);
    ff(["-f", "lavfi", "-i", "anoisesrc=d=200:c=pink:a=0.2", "-ac", "2", "-b:a", "192k", path.join(FX, "besar.mp3")]);
    await admin.fill("#luF [name=name]", "Pdt. Contoh Utama"); await admin.selectOption("#luF [name=tier]", "utama");
    await admin.setInputFiles("#luF [name=photo]", path.join(FX, "pembicara.jpg"));
    await admin.click("#luF button");
    await admin.waitForSelector("img.lu-thumb");
    const lu1 = (await api("GET", "/api/public")).data.lineup.find((l) => l.name === "Pdt. Contoh Utama");
    check(lu1 && /^\/uploads\/lineup-.*\.jpg$/.test(lu1.photo_url) && (await fetch(BASE + lu1.photo_url)).ok, "Admin mengunggah foto pembicara di lineup");
    await admin.fill("#musicF [name=title]", "Sukacita Melimpah · NDC Worship");
    await admin.setInputFiles("#musicF [name=file]", path.join(FX, "kecil.mp3"));
    await admin.click("#musicBtn");
    await admin.waitForSelector(".music-now audio");
    let S1 = (await api("GET", "/api/public")).data.settings;
    check(S1.music_title === "Sukacita Melimpah · NDC Worship" && /\.mp3$/.test(S1.music_url) && (await fetch(BASE + S1.music_url)).ok, "Admin mengunggah lagu latar MP3 beserta judulnya");
    const playableIn = (pg, u) => pg.evaluate((u) => new Promise((ok) => { const a = new Audio(); a.onloadedmetadata = () => ok(a.duration); a.onerror = () => ok(-1); a.src = u; setTimeout(() => ok(0), 10000); }), u);
    // lagu 4,8 MB (lebih dari batas satu permintaan Vercel) dikirim per potongan tanpa diubah
    const bigSize = fs.statSync(path.join(FX, "besar.mp3")).size;
    await admin.setInputFiles("#musicF [name=file]", path.join(FX, "besar.mp3"));
    await admin.click("#musicBtn");
    await admin.waitForFunction((old) => { const a = document.querySelector(".music-now audio"); return a && a.getAttribute("src") !== old; }, S1.music_url, { timeout: 120000 });
    const S2 = (await api("GET", "/api/public")).data.settings;
    const up2 = Buffer.from(await (await fetch(BASE + S2.music_url)).arrayBuffer());
    check(up2.equals(fs.readFileSync(path.join(FX, "besar.mp3"))) && await playableIn(admin, S2.music_url) > 190 && !fs.existsSync(path.join(DATA, "uploads", path.basename(S1.music_url))),
      `Lagu ${(bigSize / 1e6).toFixed(1)} MB terunggah utuh per potongan (byte sama persis), bisa diputar, lagu lama terhapus`);
    check((await api("GET", "/api/admin/settings", null, cookie)).status === 200 && (await api("POST", "/api/admin/music/finish", { upload_id: "abcdefabcdef12", total: 2, size: 10 }, cookie)).status === 400, "Unggahan lagu yang potongannya hilang ditolak");
    // lagu > 15 MB dikecilkan dulu di browser
    ff(["-f", "lavfi", "-i", "anoisesrc=d=420:c=pink:a=0.2", "-ac", "2", "-b:a", "320k", path.join(FX, "raksasa.mp3")]);
    await admin.setInputFiles("#musicF [name=file]", path.join(FX, "raksasa.mp3"));
    await admin.click("#musicBtn");
    await admin.waitForFunction((old) => { const a = document.querySelector(".music-now audio"); return a && a.getAttribute("src") !== old; }, S2.music_url, { timeout: 240000 });
    const S3 = (await api("GET", "/api/public")).data.settings;
    const up3 = Number((await fetch(BASE + S3.music_url)).headers.get("content-length"));
    const d3 = await playableIn(admin, S3.music_url);
    check(up3 < 15.8e6 && d3 > 400, `Lagu ${(fs.statSync(path.join(FX, "raksasa.mp3")).size / 1e6).toFixed(1)} MB dikecilkan jadi ${(up3 / 1e6).toFixed(1)} MB dan tetap bisa diputar (${Math.round(d3)} detik)`);
    await admin.fill("#musicF [name=title]", "Sukacita Melimpah · NDC Worship");
    await admin.setInputFiles("#musicF [name=file]", path.join(FX, "kecil.mp3"));
    await admin.click("#musicBtn");
    await admin.waitForFunction((old) => { const a = document.querySelector(".music-now audio"); return a && a.getAttribute("src") !== old; }, S3.music_url);
    await admin.fill("#luF [name=name]", "Bintang Tamu Contoh"); await admin.selectOption("#luF [name=tier]", "tamu"); await admin.click("#luF button");
    await admin.waitForTimeout(400);
    check((await api("GET", "/api/public")).data.settings.fee_per_person === 55000, "Biaya per peserta tersimpan");

    // ---------- Pendaftaran publik ----------
    const pubCtx = await browser.newContext({ ...devices["Pixel 7"] });
    // pengunjung ini dulu pernah menekan "hentikan" saat pad bawaan diputar
    await pubCtx.addInitScript(() => { if (!sessionStorage.getItem("x")) { sessionStorage.setItem("x", 1); localStorage.setItem("rpk-muted-for", "pad"); } });
    const pub = await pubCtx.newPage(); watch(pub, "landing");
    await pub.goto(BASE + "/");
    await pub.waitForSelector(".ecard");
    check(!(await pub.$("#regForm")), "Landing page tidak memuat formulir pendaftaran");
    check(!/Unsplash/i.test(await pub.locator("footer").innerText()), "Kredit foto tidak tampil di footer");
    await pub.waitForSelector(".scard img.face");
    check(await pub.locator(".scard img.face").first().getAttribute("src") === lu1.photo_url, "Lineup di website memakai foto pembicara");
    check(/Sukacita Melimpah/.test(await pub.textContent("#npTitle")), "Pemutar menampilkan judul lagu yang diunggah");
    await pub.locator("h1").first().click();
    await pub.waitForFunction(() => /Sedang diputar/.test(document.querySelector("#npState").textContent), null, { timeout: 8000 }).catch(() => {});
    check(/Sedang diputar/.test(await pub.textContent("#npState")), "Lagu baru tetap diputar pada sentuhan pertama walau pengunjung pernah menghentikan musik lama");
    await pub.screenshot({ path: path.join(SHOTS, "landing-mobile.png"), fullPage: false });
    await pub.click("#heroCta");
    await pub.waitForURL(/\/daftar\.html/);
    check(true, "Tombol Daftar sekarang membuka halaman pendaftaran terpisah");
    await pub.waitForSelector("#church option:nth-child(2)", { state: "attached" });
    await pub.screenshot({ path: path.join(SHOTS, "daftar-mobile.png"), fullPage: true });
    const churchVal = await pub.locator("#church option", { hasText: "GPdI Siloam" }).getAttribute("value");
    // --- daftar diri sendiri (pilihan bawaan) ---
    check(await pub.isChecked("[name=mode][value=sendiri]") && await pub.locator(".prow").count() === 1 && await pub.locator("#addWrap").isHidden() && !(await pub.$("#coord")),
      "Formulir bawaan: daftar diri sendiri, satu data diri, tanpa koordinator");
    await pub.selectOption("#church", churchVal); await pub.fill("#phone", "0813 1111 2222");
    await pub.locator(".prow [data-f=name]").fill("Yosua Mandiri");
    await pub.locator(".prow input[data-f=gender][value=L]").check({ force: true });
    await pub.click("#submitBtn"); await pub.waitForURL(/status\.html/); await pub.waitForSelector(".code");
    const soloCode = (await pub.locator(".code").textContent()).trim();
    const soloReg = (await api("GET", "/api/admin/registrations?q=" + soloCode, null, cookie)).data[0];
    check(soloReg && soloReg.n === 1 && soloReg.coordinator === "Yosua Mandiri", `Daftar sendiri terkirim (${soloCode}, 1 orang, pendaftar = nama peserta)`);
    check((await api("POST", "/api/registrations", { church_id: Number(churchVal), phone: "081311112222", mode: "sendiri", participants: [{ name: "A Satu", role: "peserta", gender: "L" }, { name: "B Dua", role: "peserta", gender: "P" }] })).status === 400, "Server menolak 'daftar sendiri' berisi lebih dari satu orang");
    // --- daftar rombongan ---
    await pub.goto(BASE + "/daftar.html"); await pub.waitForSelector("#church option:nth-child(2)", { state: "attached" });
    await pub.check("[name=mode][value=rombongan]", { force: true });
    check(await pub.locator(".prow").count() === 3 && await pub.locator("#addWrap").isVisible(), "Pilih Rombongan: muncul 3 baris peserta + tombol tambah");
    await pub.selectOption("#church", churchVal);
    await pub.fill("#phone", "0812 3456 7890");
    const rows = pub.locator(".prow");
    const fillRow = async (i, name, role, g) => {
      const r = rows.nth(i);
      await r.locator("[data-f=name]").fill(name);
      await r.locator(`input[value=${role}]`).check({ force: true });
      if (g) await r.locator(`input[data-f=gender][value=${g}]`).check({ force: true });
    };
    await fillRow(0, "Pdt. Yohanes", "gembala", "L");
    await fillRow(1, "Maria Angelina", "peserta", "P");
    await fillRow(2, "Kevin Pratama", "peserta", null);
    check(!(await pub.$("[data-f=age]")) && !(await pub.$("#consent")), "Formulir tidak lagi menanyakan usia");
    check(await pub.locator(".prow").first().locator("input[data-f=gender]").count() === 2, "Jenis kelamin hanya dua pilihan: Laki-laki dan Perempuan");
    await pub.click("#submitBtn");
    check(await pub.locator("#formErr").isVisible() && /jenis kelamin/.test(await pub.locator("#formErr").textContent()), "Formulir menolak peserta tanpa jenis kelamin");
    await fillRow(2, "Kevin Pratama", "peserta", "L");
    await pub.click("#submitBtn");
    await pub.waitForURL(/status\.html/);
    await pub.waitForSelector(".code");
    const regCode = (await pub.locator(".code").textContent()).trim();
    check(/^PPD27-[A-Z0-9]{5}$/.test(regCode) && /Menunggu/.test(await pub.textContent(".pill")), `Pendaftaran terkirim dengan kode ${regCode}, status menunggu`);
    const thanks = await pub.evaluate(() => ({ h: document.querySelector(".thanks h2")?.textContent || "", total: document.querySelector(".pay-total b")?.textContent || "", box: document.querySelector("#box").innerText, wa: document.querySelector(".wa-btn")?.getAttribute("href") || "" }));
    check(/Terima kasih/.test(thanks.h) && thanks.total === "Rp165.000", `Halaman terima kasih: total transfer ${thanks.total} (3 × Rp55.000)`);
    check(/BRI/.test(thanks.box) && /0123 4567 8901 234/.test(thanks.box) && /Panitia PPD Antiokhia/.test(thanks.box), "Halaman terima kasih menampilkan bank, nomor rekening, dan pemilik rekening");
    const waUrl = new URL(thanks.wa);
    check(waUrl.host === "wa.me" && waUrl.pathname === "/6281200001111" && waUrl.searchParams.get("text").includes(regCode) && waUrl.searchParams.get("text").includes("Rp165.000"), "Tombol WhatsApp panitia berisi pesan siap kirim (kode, total)");
    await pub.screenshot({ path: path.join(SHOTS, "status-menunggu.png"), fullPage: true });

    // cek status lewat formulir (kode + WA)
    await pub.goto(BASE + "/daftar.html#cek-status");
    check(!(await pub.$("#lkCode")), "Cek status tidak lagi meminta kode pendaftaran");
    await pub.fill("#lkPhone", "+62 812-3456-7890");
    await pub.click("#lookupForm button"); await pub.waitForURL(/status\.html/);
    check(new URL(pub.url()).searchParams.get("t") && /PPD27-/.test(await pub.textContent(".code")), "Cek status cukup dengan nomor WA (format +62 juga bisa)");
    // satu nomor dipakai dua kali: muncul pilihan
    await api("POST", "/api/registrations", { church_id: Number(churchVal), phone: "081234567890", mode: "sendiri", participants: [{ name: "Tambahan Satu", role: "peserta", gender: "P" }] });
    await pub.goto(BASE + "/daftar.html#cek-status"); await pub.fill("#lkPhone", "081234567890"); await pub.click("#lookupForm button");
    await pub.waitForSelector("#lkList:not([hidden]) .lk-item");
    check(await pub.locator(".lk-item").count() === 2, "Nomor dengan 2 pendaftaran menampilkan pilihan pendaftaran");
    await pub.locator(".lk-item", { hasText: "3 peserta" }).click(); await pub.waitForURL(/status\.html/);
    check((await api("POST", "/api/status/lookup", { phone: "089999999999" })).status === 404, "Nomor yang belum terdaftar ditolak dengan pesan jelas");

    // ---------- Admin menandai lunas ----------
    await admin.goto(BASE + "/admin/#pendaftaran");
    await admin.waitForSelector(`text=${regCode}`);
    await admin.screenshot({ path: path.join(SHOTS, "admin-pendaftaran.png") });
    await admin.click(`[data-code="${regCode}"]`);
    await admin.click("[data-yes]");
    await admin.waitForSelector("#toast:has-text(\"Ditandai lunas\")");
    const st = await api("GET", "/api/admin/registrations?status=lunas", null, cookie);
    check(st.data.some((r) => r.code === regCode), "Admin menandai pendaftaran lunas");

    await pub.reload(); await pub.waitForSelector(".pass img");
    await pub.waitForFunction(() => [...document.querySelectorAll(".pass img")].every((e) => e.complete), null, { timeout: 8000 }).catch(() => {});
    const imgsOk = await pub.$$eval(".pass img", (els) => els.every((e) => e.complete && e.naturalWidth > 0));
    check(imgsOk && (await pub.locator(".pass").count()) === 3, "Halaman status menampilkan 3 pass dengan QR");
    await pub.screenshot({ path: path.join(SHOTS, "status-lunas.png"), fullPage: true });

    // tambah data lain lewat API untuk mengisi nominasi
    const churchesList = (await api("GET", "/api/admin/churches", null, cookie)).data;
    const cid = (name) => churchesList.find((c) => c.name.startsWith(name)).id;
    const mk = (n, prefix) => Array.from({ length: n }, (_, i) => ({ name: `${prefix} ${i + 1}`, role: i === 0 ? "gembala" : "peserta", gender: i % 2 ? "P" : "L" }));
    await api("POST", "/api/admin/registrations", { church_id: cid("GKII"), coordinator: "Andre", phone: "081211112222", status: "lunas", participants: mk(8, "Peserta GKII") }, cookie);
    await api("POST", "/api/admin/registrations", { church_id: cid("GBI"), coordinator: "Sinta", phone: "081233334444", status: "lunas", participants: mk(5, "Peserta GBI") }, cookie);
    await api("POST", "/api/admin/registrations", { church_id: cid("GKE"), coordinator: "Daniel", phone: "081255556666", status: "menunggu", participants: mk(4, "Peserta GKE") }, cookie);

    // ---------- Keuangan ----------
    let fin = (await api("GET", "/api/admin/finance", null, cookie)).data;
    check(fin.summary.registration_income === 16 * 55000 && fin.summary.registration_count === 3 && fin.summary.income === 880000,
      "Uang pendaftaran masuk otomatis dari 3 pendaftaran lunas (16 × Rp55.000 = Rp880.000)");
    await admin.goto(BASE + "/admin/#keuangan"); await admin.waitForSelector("#addIn");
    const addFin = async (btn, kind, cat, amount, note) => {
      await admin.click(btn); await admin.waitForSelector("dialog[open] #ff");
      await admin.selectOption("#ffCat", cat); await admin.fill("#ffAmt", amount); await admin.fill("#ff [name=note]", note);
      await admin.click("#ff button.primary"); await admin.waitForSelector("dialog[open]", { state: "detached" }).catch(() => {}); await admin.waitForSelector("#addIn");
    };
    await addFin("#addIn", "in", "Persembahan", "2500000", "Persembahan ibadah pembukaan");
    await addFin("#addIn", "in", "Sponsor", "5.000.000", "Toko Sinar Jaya");
    await addFin("#addOut", "out", "Konsumsi", "3200000", "Makan 4 hari");
    await addFin("#addOut", "out", "Sewa-menyewa", "1500000", "Sound system");
    await addFin("#addOut", "out", "Transportasi", "750000", "Bus pemuda");
    fin = (await api("GET", "/api/admin/finance", null, cookie)).data;
    check(fin.summary.income === 880000 + 7500000 && fin.summary.expense === 5450000 && fin.summary.balance === 8380000 - 5450000,
      `Pemasukan & pengeluaran lewat form: masuk ${fin.summary.income.toLocaleString("id-ID")}, keluar ${fin.summary.expense.toLocaleString("id-ID")}, saldo ${fin.summary.balance.toLocaleString("id-ID")}`);
    const fv = await admin.evaluate(() => ({ tiles: [...document.querySelectorAll(".fin-tiles .tile b")].map((b) => b.textContent), top: [...document.querySelectorAll(".fin-top")].map((o) => o.children.length), rows: document.querySelectorAll("#finTable tbody tr").length, firstTopIn: document.querySelector(".fin-top li .num")?.textContent }));
    check(fv.tiles.join("|") === "Rp8.380.000|Rp5.450.000|Rp2.930.000" && fv.firstTopIn === "Rp5.000.000" && fv.rows === 8, `Dashboard keuangan: kartu total, top pemasukan/pengeluaran, ${fv.rows} baris rincian`);
    const fit = await admin.evaluate(() => {
      const bs = [...document.querySelectorAll(".fin-tiles .tile b")], old = bs.map((b) => b.textContent);
      bs.forEach((b) => (b.textContent = "−Rp12.345.678.900"));
      const ok = bs.every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().height < 40) && new Set([...document.querySelectorAll(".fin-tiles .tile")].map((t) => Math.round(t.getBoundingClientRect().height))).size === 1;
      bs.forEach((b, i) => (b.textContent = old[i])); return ok;
    });
    check(fit, "Kartu statistik muat angka belasan miliar dalam satu baris, tinggi kartu seragam");
    check(!(await admin.$("#payF")) && !(await admin.$("#finLine")) && !(await admin.$(".fin-vs")), "Menu Keuangan tanpa grafik dan tanpa pengaturan pembayaran");
    await admin.selectOption("#finFlow", "out");
    check(await admin.locator("#finTable tbody tr").count() === 3 && await admin.locator("#finCat option").count() === 12, "Filter Uang keluar hanya menampilkan pengeluaran dan jenis pengeluaran");
    await admin.selectOption("#finFlow", "in");
    check(await admin.locator("#finTable tbody tr").count() === 5, "Filter Uang masuk hanya menampilkan pemasukan");
    await admin.selectOption("#finFlow", "out");
    await admin.screenshot({ path: path.join(SHOTS, "admin-keuangan.png"), fullPage: true });
    const bad1 = await api("POST", "/api/admin/finance", { kind: "out", category: "Jalan-jalan", amount: 1000, at: "2027-07-06T10:00" }, cookie);
    const bad2 = await api("POST", "/api/admin/finance", { kind: "in", category: "Sponsor", amount: 0, at: "2027-07-06T10:00" }, cookie);
    check(bad1.status === 400 && bad2.status === 400, "Jenis dan jumlah transaksi divalidasi");
    const sewa = fin.entries.find((e) => e.category === "Sewa-menyewa");
    await api("PUT", "/api/admin/finance/" + sewa.id, { kind: "out", category: "Sewa-menyewa", amount: 1800000, at: "2027-07-05T09:00", note: "Sound system + genset" }, cookie);
    const tr = fin.entries.find((e) => e.category === "Transportasi");
    await api("DELETE", "/api/admin/finance/" + tr.id, null, cookie);
    fin = (await api("GET", "/api/admin/finance", null, cookie)).data;
    check(fin.summary.expense === 3200000 + 1800000 && fin.entries.find((e) => e.id === sewa.id).at === "2027-07-05T02:00:00.000Z", "Transaksi bisa diubah (waktu WIB tersimpan benar) dan dihapus");
    const pubFin = (await api("GET", "/api/public")).data.finance;
    check(pubFin && pubFin.income === fin.summary.income && Object.keys(pubFin).sort().join() === "expense,income,updated_at" && !JSON.stringify(pubFin).includes("Toko Sinar Jaya"), "Ringkasan keuangan publik tanpa rincian keterangan transaksi");
    const lp = await (await browser.newContext()).newPage();
    await lp.goto(BASE + "/"); await lp.waitForSelector("#keuangan:not([hidden])");
    check(await lp.textContent("#finIn") === "Rp" + fin.summary.income.toLocaleString("id-ID") && await lp.textContent("#finOut") === "Rp" + fin.summary.expense.toLocaleString("id-ID") && await lp.locator("#keuangan .fin-kpi").count() === 2, "Landing page hanya menampilkan total pemasukan dan total pengeluaran");
    await lp.locator("#keuangan").screenshot({ path: path.join(SHOTS, "landing-keuangan.png") });
    await api("PUT", "/api/admin/settings", { finance_public: false }, cookie);
    check((await api("GET", "/api/public")).data.finance === null, "Ringkasan keuangan bisa disembunyikan dari website");
    await api("PUT", "/api/admin/settings", { finance_public: true }, cookie);
    const finCsv = await (await fetch(BASE + "/api/admin/export/finance.csv", { headers: { Cookie: cookie } })).text();
    check(/Uang pendaftaran/.test(finCsv) && /Sound system \+ genset/.test(finCsv) && finCsv.split("\n").length === 1 + 3 + 4, "Export CSV keuangan berisi transaksi manual + uang pendaftaran");

    // ---------- Scanner (HP Android) ----------
    const parts = (await api("GET", "/api/admin/participants?status=lunas", null, cookie)).data;
    const yoh = parts.find((p) => p.name === "Pdt. Yohanes");
    const kevin = parts.find((p) => p.name === "Kevin Pratama");
    await api("POST", "/api/admin/users", { username: "scan-pintu1", name: "Petugas Pintu 1", role: "scanner", password: "pintu12345" }, cookie);

    // video kamera palsu berisi QR Yohanes
    const png = path.join(DATA, "qr.png"), y4m = path.join(DATA, "qr.y4m");
    await QRCode.toFile(png, yoh.qr_token, { margin: 2, width: 400 });
    execFileSync("python3", [path.join(__dirname, "make_y4m.py"), png, y4m]);
    const camBrowser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${y4m}`] });
    const scanCtx = await camBrowser.newContext({ ...devices["Pixel 7"], permissions: ["camera"] });
    const sc = await scanCtx.newPage(); watch(sc, "scanner");
    await sc.goto(BASE + "/scan/");
    await sc.waitForSelector("#scrLogin:not([hidden])");
    await sc.fill("#lgUser", "scan-pintu1"); await sc.fill("#lgPass", "pintu12345"); await sc.click("#lgBtn");
    await sc.waitForSelector("#scrHome:not([hidden])");
    await sc.waitForFunction(() => document.querySelectorAll(".session").length === 3);
    check(/16 peserta lunas, 3 sesi/.test(await sc.textContent("#dataInfo")), "Scanner login dan mengunduh 16 peserta lunas + 3 sesi (yang belum lunas tidak ikut)");
    await sc.evaluate(() => navigator.serviceWorker.ready);
    await sc.reload(); await sc.waitForSelector("#scrHome:not([hidden])");
    check(await sc.evaluate(() => !!navigator.serviceWorker.controller), "Service worker aktif dan mengendalikan aplikasi");
    await sc.screenshot({ path: path.join(SHOTS, "scanner-home.png") });

    // scan lewat kamera (QR asli didekode jsQR)
    await sc.locator(".session", { hasText: "Registrasi ulang" }).click();
    await sc.waitForSelector("#result.ok", { timeout: 15000 });
    check((await sc.textContent("#rName")) === "Pdt. Yohanes", "Kamera membaca QR di ID card dan mencatat Pdt. Yohanes (hijau)");
    const bp = await sc.evaluate(() => window.__rpkLastBeep);
    check(bp && bp.kind === "ok" && bp.state === "running", `Scan berhasil berbunyi sukses (audio ${bp && bp.state})`);
    await sc.screenshot({ path: path.join(SHOTS, "scanner-scan-ok.png") });
    await sc.waitForTimeout(3600); // QR yang sama masih di depan kamera setelah jeda → kuning
    await sc.waitForSelector("#result.dup", { timeout: 10000 });
    check(/Sudah tercatat/.test(await sc.textContent("#rState")), "QR yang sama di sesi yang sama ditandai 'sudah tercatat' (kuning)");
    await sc.screenshot({ path: path.join(SHOTS, "scanner-scan-dup.png") });

    // scan pertama terkirim otomatis karena HP sedang online
    let auto = 0;
    for (let i = 0; i < 20 && !auto; i++) { await sc.waitForTimeout(500); auto = (await api("GET", "/api/admin/attendance", null, cookie)).data.length; }
    check(auto === 1, "Saat online, scan langsung terkirim otomatis ke server");

    // ---------- OFFLINE ----------
    await scanCtx.setOffline(true);
    await sc.click("[data-tab=code]");
    await sc.fill("#codeIn", kevin.code.toLowerCase()); await sc.click("#codeForm button");
    await sc.waitForSelector("#result.ok");
    check((await sc.textContent("#rName")) === "Kevin Pratama", "OFFLINE: ketik kode peserta tetap tercatat");
    await sc.fill("#codeIn", "PPD27-ZZZZZ-999"); await sc.click("#codeForm button");
    await sc.waitForSelector("#result.err");
    check(true, "Kode tak dikenal ditandai merah");
    await sc.click("[data-tab=name]");
    await sc.fill("#nameQ", "maria ang");
    await sc.waitForSelector("#nameResults [data-p]");
    await sc.click("#nameResults [data-p]");
    await sc.waitForSelector("#result.ok");
    check((await sc.textContent("#rName")) === "Maria Angelina", "OFFLINE: cari nama lalu catat hadir");
    await sc.screenshot({ path: path.join(SHOTS, "scanner-cari-nama.png") });
    const tb = await sc.evaluate(() => { const r = document.querySelector(".tabs").getBoundingClientRect(); return { bottomGap: innerHeight - r.bottom, fixed: getComputedStyle(document.querySelector(".tabs")).position }; });
    check(tb.fixed === "fixed" && tb.bottomGap >= 8 && tb.bottomGap <= 40, `Tab Kamera/Cari nama/Ketik kode mengambang di bawah layar (jarak ${Math.round(tb.bottomGap)}px)`);
    // geser ke kanan untuk kembali
    const swipe = (dx, dy = 0) => sc.evaluate(([dx, dy]) => {
      const el = document.querySelector("#scrScan .bar"), y = 300;
      const t = (x, yy) => new Touch({ identifier: 1, target: el, clientX: x, clientY: yy });
      el.dispatchEvent(new TouchEvent("touchstart", { touches: [t(20, y)], bubbles: true, cancelable: true }));
      for (let i = 1; i <= 8; i++) el.dispatchEvent(new TouchEvent("touchmove", { touches: [t(20 + dx * i / 8, y + dy * i / 8)], bubbles: true, cancelable: true }));
      el.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: [t(20 + dx, y + dy)], bubbles: true, cancelable: true }));
    }, [dx, dy]);
    await swipe(60, 0); await sc.waitForTimeout(400);
    const stayed = await sc.isVisible("#scrScan");
    await swipe(40, 200); await sc.waitForTimeout(400);
    const stayed2 = await sc.isVisible("#scrScan");
    await swipe(260, 10); await sc.waitForSelector("#scrHome:not([hidden])", { timeout: 3000 });
    check(stayed && stayed2, "Geser ke kanan untuk kembali: geser pendek atau scroll vertikal tidak menutup layar scan");
    check(true, "Geser ke kanan cukup jauh kembali ke daftar sesi");
    const dl = await sc.evaluate(() => { const h = document.querySelector(".sec-head"), b = document.querySelector("#dlBtn"), t = h.querySelector("h2");
      const rb = b.getBoundingClientRect(), rt = t.getBoundingClientRect(); return { inHead: h.contains(b), txt: b.textContent, primary: b.classList.contains("primary"), aligned: Math.abs((rb.top + rb.bottom) / 2 - (rt.top + rt.bottom) / 2) < 4 }; });
    check(dl.inHead && dl.txt === "Update Jadwal Terbaru" && !dl.primary && dl.aligned, "Tombol 'Update Jadwal Terbaru' (secondary) sejajar dengan judul Pilih sesi");
    check(/Offline/.test(await sc.textContent("#conn")), "Beranda scanner menunjukkan status Offline");
    const pendingBefore = Number(await sc.textContent("#pendingN"));
    check(pendingBefore === 2, `Ada 2 scan offline menunggu terkirim (terbaca ${pendingBefore})`);
    // aplikasi tetap terbuka saat dimuat ulang tanpa internet
    await sc.reload(); await sc.waitForSelector("#scrHome:not([hidden])", { timeout: 10000 });
    check(true, "OFFLINE: aplikasi scanner tetap terbuka setelah dimuat ulang tanpa internet");
    await sc.locator(".session", { hasText: "Seminar 1" }).click();
    await sc.click("[data-tab=code]");
    const seminar1 = parts.filter((p) => p.church.startsWith("GKII")).slice(0, 7).concat(parts.filter((p) => p.church.startsWith("GBI")).slice(0, 5));
    for (const p of seminar1) { await sc.fill("#codeIn", p.code); await sc.click("#codeForm button"); await sc.waitForTimeout(80); }
    await sc.click("#backBtn"); await sc.waitForSelector("#scrHome:not([hidden])");
    await sc.screenshot({ path: path.join(SHOTS, "scanner-offline.png") });
    const pending2 = Number(await sc.textContent("#pendingN"));
    check(pending2 === 14, `14 scan offline tersimpan di HP (terbaca ${pending2})`);
    const serverBefore = (await api("GET", "/api/admin/attendance", null, cookie)).data.length;
    check(serverBefore === 1, `Server baru menerima 1 scan (yang online), terbaca ${serverBefore}`);

    // ---------- WiFi berbayar belum login (captive portal) ----------
    await sc.route("**/api/ping*", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<html>Login WiFi Rp5.000/jam</html>" }));
    await scanCtx.setOffline(false);
    await sc.click("#syncBtn");
    await sc.waitForSelector("#syncMsg:not([hidden])");
    const capMsg = await sc.textContent("#syncMsg"), capConn = await sc.textContent("#conn"), capPending = await sc.textContent("#pendingN");
    check(/login WiFi/i.test(capMsg) && /WiFi perlu login/.test(capConn) && capPending === "14", `WiFi berbayar yang belum login terdeteksi, 14 scan tetap aman (${capConn} · ${capPending})`);
    await sc.screenshot({ path: path.join(SHOTS, "scanner-captive.png") });
    await sc.unroute("**/api/ping*");

    // ---------- Sinkron ----------
    await sc.click("#syncBtn");
    await sc.waitForFunction(() => document.querySelector("#pendingN").textContent === "0", null, { timeout: 15000 });
    const serverAfter = (await api("GET", "/api/admin/attendance", null, cookie)).data.length;
    check(serverAfter === 15, `Setelah sinkron, server punya 15 scan (terbaca ${serverAfter})`);
    // sinkron ulang tidak menggandakan
    await sc.click("#syncBtn"); await sc.waitForTimeout(1200);
    check((await api("GET", "/api/admin/attendance", null, cookie)).data.length === 15, "Sinkron ulang tidak menggandakan data");
    await sc.screenshot({ path: path.join(SHOTS, "scanner-synced.png") });

    // HP kedua mencatat orang yang sama → ditolak sebagai duplikat oleh server, tetap dianggap terkirim
    const sc2Ctx = await browser.newContext({ ...devices["Pixel 7"] });
    const sc2 = await sc2Ctx.newPage(); watch(sc2, "scanner2");
    await sc2.goto(BASE + "/scan/"); await sc2.fill("#lgUser", "admin"); await sc2.fill("#lgPass", "panitia-rahasia"); await sc2.click("#lgBtn");
    await sc2.waitForSelector("#scrHome:not([hidden])");
    await sc2.locator(".session", { hasText: "Seminar 1" }).click();
    await sc2.click("[data-tab=code]"); await sc2.fill("#codeIn", seminar1[0].code); await sc2.click("#codeForm button");
    await sc2.waitForSelector("#result.dup");
    check(true, "HP kedua langsung tahu peserta sudah di-scan HP pertama (data ditarik saat unduh)");

    // ---------- Hasil ----------
    const rk = (await api("GET", "/api/admin/rankings", null, cookie)).data;
    check(rk.most_participants[0].church.startsWith("GBI") || rk.most_participants[0].church.startsWith("GKII"), `Nominasi peserta terbanyak: ${rk.most_participants.map((r) => r.church + "=" + r.present).join(", ")}`);
    check(rk.most_active[0].church.startsWith("GBI") && rk.most_active.every((r) => r.confirmed >= 5), `Nominasi paling aktif dihitung per peserta (GBI 5/5 mengalahkan GKII 7/8): ${rk.most_active.map((r) => r.church + "=" + r.seminar_per_person).join(", ")}`);
    await admin.goto(BASE + "/admin/#hasil");
    await admin.waitForSelector("text=Gereja paling aktif seminar");
    await admin.fill("#ctF [name=contest]", "Lomba paduan suara"); await admin.fill("#ctF [name=winner]", "Paduan suara GPdI Siloam"); await admin.click("#ctF button");
    await admin.waitForSelector("#toast:has-text(\"Pemenang ditambahkan\")");
    await admin.check("#pub"); await admin.waitForSelector("#toast:has-text(\"Hasil tampil\")");
    await admin.screenshot({ path: path.join(SHOTS, "admin-hasil.png"), fullPage: true });
    const deskCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const desk = await deskCtx.newPage(); watch(desk, "landing-desktop");
    await desk.goto(BASE + "/");
    await desk.waitForSelector(".rank li");
    check(/Papan skor akhir/.test(await desk.textContent("#scoreTitle")) && /paduan suara/i.test(await desk.textContent("#contests")), "Website menampilkan nominasi dan pemenang lomba setelah dipublikasikan");
    await desk.screenshot({ path: path.join(SHOTS, "landing-desktop.png"), fullPage: true });

    // ---------- Cetak ID card ----------
    const pr = await adminCtx.newPage(); watch(pr, "print");
    await pr.goto(BASE + "/admin/print.html");
    await pr.waitForSelector("#printBtn:not([disabled])");
    check((await pr.locator(".card").count()) === 16, "Halaman cetak berisi 16 ID card (hanya peserta lunas)");
    await pr.screenshot({ path: path.join(SHOTS, "print-idcard.png") });
    await pr.emulateMedia({ media: "print" });
    await pr.pdf({ path: path.join(SHOTS, "contoh-idcard.pdf"), format: "A4", printBackground: true });

    // halaman admin lain terbuka tanpa error
    for (const v of ["ringkasan", "peserta", "galeri", "akun"]) {
      await admin.goto(BASE + "/admin/#" + v); await admin.waitForTimeout(500);
      if (v === "ringkasan" || v === "peserta") await admin.screenshot({ path: path.join(SHOTS, `admin-${v}.png`) });
    }
    // Peserta: urutkan
    await admin.goto(BASE + "/admin/#peserta"); await admin.waitForSelector("#pTable tbody tr");
    const names = async () => admin.$$eval("#pTable tbody tr td:nth-child(2)", (t) => t.map((x) => x.firstChild.textContent.trim()));
    await admin.selectOption("#pSort", "name:-1");
    const zToA = await names();
    await admin.selectOption("#pSort", "scans:-1");
    const scansCol = await admin.$$eval("#pTable tbody tr td:nth-child(7)", (t) => t.map((x) => Number(x.textContent)));
    await admin.click("th[data-sort=name]");
    const aToZ = await names();
    check(zToA.join() === [...zToA].sort((a, b) => b.localeCompare(a, "id")).join() && aToZ.join() === [...aToZ].sort((a, b) => a.localeCompare(b, "id")).join()
      && scansCol.every((v, i) => i === 0 || scansCol[i - 1] >= v), "Peserta bisa diurutkan (nama Z–A, scan terbanyak, klik judul kolom)");
    // Jadwal & kehadiran digabung
    check(!(await admin.$("a[data-nav=kehadiran]")) && /kehadiran/i.test(await admin.textContent("a[data-nav=jadwal]")), "Menu Jadwal dan Kehadiran digabung");
    await admin.goto(BASE + "/admin/#jadwal"); await admin.waitForSelector("[data-open]");
    await admin.locator("tr[data-open]", { hasText: "Registrasi ulang" }).locator("td").nth(1).click();
    await admin.waitForSelector("#aTable");
    const hadirTxt = await admin.textContent(".tiles .tile");
    check(/\/admin\/#jadwal\/\d+$/.test(admin.url()) && /hadir/.test(hadirTxt) && (await admin.locator("#aTable tbody tr").count()) > 0 && await admin.locator(".bar-row").count() > 0,
      `Klik sesi membuka detail kehadiran (${hadirTxt.replace(/\s+/g, " ").trim()})`);
    await admin.screenshot({ path: path.join(SHOTS, "admin-kehadiran.png"), fullPage: true });
    await admin.goto(BASE + "/admin/#kehadiran"); await admin.waitForTimeout(400);
    check(/#jadwal$/.test(admin.url()), "Alamat lama #kehadiran diarahkan ke Jadwal & kehadiran");
    // Galeri: link Google Drive
    await admin.goto(BASE + "/admin/#galeri"); await admin.waitForSelector("#driveF");
    await admin.fill("#driveF [name=gallery_drive_url]", "https://drive.google.com/drive/folders/contoh123"); await admin.click("#driveF button");
    await admin.waitForSelector("#toast:has-text(\"Link Google Drive disimpan\")");
    const pg = await (await browser.newContext()).newPage();
    await pg.goto(BASE + "/"); await pg.waitForSelector("#driveWrap:not([hidden])");
    check(await pg.getAttribute("#driveLink", "href") === "https://drive.google.com/drive/folders/contoh123" && await pg.getAttribute("#driveLink", "target") === "_blank",
      "Tombol 'Lihat semua foto' di landing membuka Google Drive di tab baru");
    await admin.setViewportSize({ width: 1440, height: 700 });
    await admin.goto(BASE + "/admin/#keuangan"); await admin.waitForSelector("#finTable tbody tr");
    await admin.mouse.wheel(0, 1500); await admin.waitForTimeout(300);
    const stuck = await admin.evaluate(() => ({ y: scrollY, side: document.querySelector(".side").getBoundingClientRect().top, head: document.querySelector(".view>.head").getBoundingClientRect().top }));
    check(stuck.y > 100 && stuck.side === 0 && stuck.head === 0, `Sidebar & header halaman tetap di tempat saat konten di-scroll (scroll ${stuck.y}px)`);
    // Contentsquare/Hotjar: server aslinya disimulasikan (tidak bisa dijangkau dari lingkungan tes)
    {
      const cctx = await browser.newContext(); const cp = await cctx.newPage();
      const hits = [], csp = [];
      const ga = [];
      await cctx.route(/googletagmanager\.com|google-analytics\.com/, (r) => {
        const u = r.request().url();
        if (u.includes("/gtag/js")) return r.fulfill({ contentType: "application/javascript", body: `
          (() => { window.dataLayer = window.dataLayer || []; const send = (a) => window.__ga(JSON.stringify([...a]));
          (window.dataLayer || []).forEach(send); const p = window.dataLayer.push.bind(window.dataLayer);
          window.dataLayer.push = (a) => { send(a); return p(a); }; })();` });
        ga.push(decodeURIComponent(u)); return r.fulfill({ status: 204, body: "" });
      });
      await cctx.route(/contentsquare\.(net|com)/, (r) => {
        hits.push(r.request().url());
        if (r.request().url().endsWith(".js")) return r.fulfill({ contentType: "application/javascript", body: `
          window.__csTag = 1; { const s = document.createElement("script"); s.textContent = "window.__csInline = 1"; document.head.appendChild(s); }
          fetch("https://c.contentsquare.net/pageview?u=" + encodeURIComponent(location.pathname), { mode: "no-cors" });
          new Image().src = "https://q.contentsquare.net/px.gif";` });
        return r.fulfill({ status: 204, body: "" });
      });
      await cctx.exposeBinding("__cspv", (_, v) => csp.push(v));
      await cctx.exposeBinding("__ga", (_, v) => ga.push(v));
      await cctx.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => window.__cspv(e.blockedURI + " " + e.violatedDirective)));
      const tagged = {};
      for (const pth of ["/", "/daftar.html", "/status.html", "/admin/login.html", "/scan/", "/wallboard.html"]) {
        hits.length = 0; csp.length = 0;
        await cp.goto(BASE + pth); await cp.waitForTimeout(700);
        tagged[pth] = { ga: ga.splice(0).some((u) => u.includes('["config","G-151BQY9JNE"]')), tag: hits.some((u) => u.includes("/uxa/79245453604b6.js")), pv: hits.some((u) => u.includes("pageview")), inline: await cp.evaluate(() => !!window.__csInline), csp: csp.filter((v) => /contentsquare|inline/.test(v)) };
      }
      const pub = ["/", "/daftar.html"].every((x) => tagged[x].ga && tagged[x].tag && tagged[x].pv && tagged[x].inline && !tagged[x].csp.length);
      const priv = ["/status.html", "/admin/login.html", "/scan/", "/wallboard.html"].every((x) => !tagged[x].tag && !tagged[x].ga);
      check(pub && priv, "Contentsquare/Hotjar & Google Analytics termuat di landing & daftar tanpa pelanggaran CSP; tidak dimuat di status, admin, scanner, wallboard" + (pub && priv ? "" : " " + JSON.stringify(tagged)));
      // event sign_up saat pendaftaran terkirim, tanpa data pribadi
      await cp.goto(BASE + "/daftar.html"); await cp.waitForSelector("#church option:nth-child(2)", { state: "attached" });
      await cp.selectOption("#church", churchVal); await cp.fill("#phone", "0813 7777 0001");
      await cp.locator(".prow [data-f=name]").fill("Tamar Analitik"); await cp.locator(".prow input[data-f=gender][value=P]").check({ force: true });
      ga.length = 0; await cp.click("#submitBtn"); await cp.waitForURL(/status\.html/); await cp.waitForTimeout(500);
      const su = ga.find((u) => u.includes('"sign_up"')) || "";
      check(/"method":"sendiri"/.test(su) && /"participants":1/.test(su) && !/Tamar|0813|7777|Siloam/.test(su) && !ga.some((u) => /Tamar|7777/.test(u)), "GA menerima event sign_up (cara daftar & jumlah peserta) tanpa nama, nomor HP, atau gereja");
      const strict = (await fetch(BASE + "/status.html")).headers.get("content-security-policy");
      check(/script-src 'self';/.test(strict) && !/contentsquare/.test(strict), "Halaman status tetap memakai CSP ketat tanpa skrip pihak ketiga");
      await cctx.close();
    }
    // iPhone: tidak ada tombol install otomatis → scanner menampilkan petunjuk "Tambah ke Layar Utama"
    {
      const { devices } = require("playwright");
      const ictx = await browser.newContext({ ...devices["iPhone 13"], defaultBrowserType: undefined }); const ip = await ictx.newPage();
      await ip.goto(BASE + "/scan/"); await ip.waitForSelector("#scrLogin:not([hidden])");
      const hint = ip.locator("#scrLogin [data-install]");
      const txt = (await hint.isVisible()) ? await hint.textContent() : "";
      const head = await ip.evaluate(() => ({ icon: document.querySelector("link[rel=apple-touch-icon]")?.href, cap: document.querySelector("meta[name=apple-mobile-web-app-capable]")?.content }));
      const iconRes = await fetch(head.icon || BASE + "/x"); const iconBuf = Buffer.from(await iconRes.arrayBuffer());
      check(/Bagikan/.test(txt) && /Tambah ke Layar Utama/.test(txt) && /login di sana/.test(txt) && head.cap === "yes" && iconRes.ok && iconBuf.readUInt32BE(16) === 180,
        "iPhone: scanner menampilkan cara 'Tambah ke Layar Utama' dan punya ikon 180px untuk Layar Utama");
      await ip.screenshot({ path: path.join(SHOTS, "scanner-iphone-pasang.png") });
      await hint.locator("[data-install-close]").click(); await ip.reload(); await ip.waitForSelector("#scrLogin:not([hidden])");
      check(await ip.locator("#scrLogin [data-install]").isHidden(), "Petunjuk pasang bisa ditutup dan tidak muncul lagi");
      await ictx.close();
    }
    check(true, "Semua halaman admin terbuka");

    // ---------- Wallboard TV + penghitung pengunjung ----------
    const before = (await api("GET", "/api/wallboard", null, cookie)).data.visitors;
    const visits = async () => (await api("GET", "/api/wallboard", null, cookie)).data.visitors;
    const vctx = await browser.newContext({ userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36" }); const vp = await vctx.newPage();
    await vp.goto(BASE + "/"); await vp.waitForTimeout(600); await vp.goto(BASE + "/daftar.html"); await vp.waitForTimeout(600);
    const after = await visits();
    check(after === before + 1, `Pengunjung website terhitung per perangkat (2 halaman dibuka di 1 HP → +1, total ${after})`);
    const wctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } }); const wp = await wctx.newPage(); watch(wp, "wallboard");
    await wp.goto(BASE + "/admin/wallboard.html");
    await wp.waitForURL(/login\.html/);
    check(/login\.html\?next=%2Fwallboard\.html/.test(wp.url()), "Wallboard tanpa login/link TV diarahkan ke halaman login (alamat lama dialihkan)");
    await wp.fill("#lgUser", "admin"); await wp.fill("#lgPass", "panitia-rahasia"); await wp.click("#lgBtn");
    await wp.waitForURL(/wallboard\.html$/); await wp.waitForSelector("#rank li .nm"); await wp.waitForTimeout(1200);
    const wb = await api("GET", "/api/wallboard", null, cookie);
    const shown = await wp.evaluate(() => ({ p: document.querySelector("#kPeserta").textContent, g: document.querySelector("#kGereja").textContent, v: document.querySelector("#kVisit").textContent, top: document.querySelector("#rank .nm").textContent, feed: document.querySelectorAll("#feed li:not([hidden])").length, now: document.querySelector("#now").innerText, overflow: document.documentElement.scrollHeight > innerHeight + 2 }));
    check(shown.p === wb.data.participants.toLocaleString("id-ID") && shown.g === String(wb.data.churches) && shown.v === wb.data.visitors.toLocaleString("id-ID") && shown.top === wb.data.top_churches[0].church && shown.feed > 0 && !shown.overflow,
      `Wallboard TV: ${shown.p} peserta, ${shown.g} gereja, ${shown.v} pengunjung, teratas ${shown.top}, muat satu layar 1080p`);
    const panel = () => wp.evaluate(() => ({ tag: document.querySelector("#nowTag").innerText, now: document.querySelector("#now").innerText, next: document.querySelector("#next").innerText, h: [document.querySelector(".mid > .card"), ...document.querySelectorAll(".stack > .card")].map((e) => e.getBoundingClientRect()) }));
    const pre = await panel();
    check(/Belum dimulai/.test(pre.tag) && /Registrasi ulang/i.test(pre.next), "Sebelum acara: 'Belum dimulai', kartu Acara berikutnya menampilkan sesi pertama");
    check(Math.abs(pre.h[0].top - pre.h[1].top) < 1 && Math.abs(pre.h[0].bottom - pre.h[2].bottom) < 1 && pre.h[2].height < pre.h[1].height,
      "Kartu Acara berlangsung + Acara berikutnya (lebih kecil) setinggi kartu Peserta terbanyak");
    // saat acara: sesi yang jamnya sedang berjalan tampil beserta jumlah hadir
    await wp.clock.install({ time: new Date(wb.data.sessions.find((x) => x.title === "Registrasi ulang").start).getTime() + 30 * 60e3 });
    await wp.reload(); await wp.waitForSelector("#now .title"); await wp.waitForTimeout(800);
    const reg = wb.data.sessions.find((x) => x.title === "Registrasi ulang");
    const live = await panel();
    check(/Sedang berlangsung/.test(live.tag) && /Registrasi ulang/i.test(live.now) && /daftar ulang/i.test(live.now) && live.now.includes(String(reg.present)) && /Seminar 1/i.test(live.next),
      `Check-in berlangsung: ${live.now.replace(/\s+/g, " ").trim()} · berikutnya ${live.next.replace(/\s+/g, " ").trim()}`);
    const sem = wb.data.sessions.find((x) => x.title.startsWith("Seminar 1"));
    await wp.clock.setSystemTime(new Date(sem.start).getTime() + 10 * 60e3); await wp.reload(); await wp.waitForSelector("#now .facts"); await wp.waitForTimeout(600);
    const semNow = await panel();
    check(/Ev\. Maria Tan/.test(semNow.now) && /Identitas di dalam Kristus/.test(semNow.now) && /hadir/i.test(semNow.now) && /Seminar 2/i.test(semNow.next),
      `Seminar berlangsung menampilkan pembicara, topik, peserta hadir: ${semNow.now.replace(/\s+/g, " ").trim()}`);
    check(!JSON.stringify(wb.data).includes("Pdt. Yohanes") && !JSON.stringify(wb.data).includes("0812"), "Wallboard tidak memuat nama atau nomor WA peserta");
    await wp.screenshot({ path: path.join(SHOTS, "wallboard-1080p.png") });
    // link khusus TV: tanpa login, hanya bisa membaca wallboard
    const wk = (await api("POST", "/api/admin/wallboard-key", {}, cookie)).data.key;
    const tv = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage(); watch(tv, "tv");
    await tv.goto(BASE + "/wallboard.html#k=" + wk); await tv.waitForSelector("#rank li .nm");
    const tvUrl = tv.url(), tvStored = await tv.evaluate(() => localStorage.getItem("rpk-wall-key"));
    const withKey = (u) => fetch(BASE + u, { headers: { "X-Wallboard-Key": wk } }).then((r) => r.status);
    check(/wallboard\.html$/.test(tvUrl) && tvStored === wk && await withKey("/api/admin/summary") === 401 && await withKey("/api/admin/participants") === 401,
      "Link layar TV: tampil tanpa login, kunci hilang dari alamat, tidak bisa membuka data admin");
    await tv.reload(); await tv.waitForSelector("#rank li .nm");
    await api("DELETE", "/api/admin/wallboard-key", null, cookie);
    check(await withKey("/api/wallboard") === 401 && (await api("POST", "/api/admin/wallboard-key", {}, cookie)).data.key !== wk, "Link layar TV bisa dicabut dan dibuat ulang");

    // ---------- perlindungan data & keamanan tambahan ----------
    const st0 = await api("GET", "/api/status/" + (await api("POST", "/api/status/lookup", { phone: "081234567890" })).data.status_token);
    check(st0.data.phone === "0812****7890" && st0.headers.get("cache-control") === "no-store" && /noindex/.test(st0.headers.get("x-robots-tag") || ""), "Halaman status menyamarkan nomor WA, tidak di-cache, tidak diindeks");
    const cid1 = (await api("GET", "/api/public")).data.churches[0].id;
    check((await api("POST", "/api/registrations", { church_id: cid1, phone: "081300000001", website: "http://spam", participants: [{ name: "Bot", role: "peserta", gender: "L" }] })).status === 400, "Kolom jebakan bot menolak pendaftaran otomatis");
    await api("POST", "/api/admin/registrations", { church_id: cid1, status: "lunas", participants: [{ name: "=HYPERLINK(\"http://x\")", role: "peserta", gender: "L" }] }, cookie);
    const csvTxt = await (await fetch(BASE + "/api/admin/export/participants.csv", { headers: { Cookie: cookie } })).text();
    check(csvTxt.includes(`"'=HYPERLINK(""http://x"")"`) && !/(^|,)"?=HYPERLINK/m.test(csvTxt), "Export CSV aman dari rumus Excel berbahaya");
    const home = await fetch(BASE + "/admin/login.html");
    check(/script-src 'self'(;|$)/.test(home.headers.get("content-security-policy") || "") && /max-age/.test(home.headers.get("strict-transport-security") || "") && /frame-ancestors 'none'/.test(home.headers.get("content-security-policy")),
      "Header keamanan aktif di admin: CSP tanpa skrip inline, HSTS, anti-iframe");
    const robots = await (await fetch(BASE + "/robots.txt")).text();
    check(/Disallow: \/admin\//.test(robots) && /Disallow: \/status\.html/.test(robots), "robots.txt melarang mesin pencari membuka admin dan halaman status");
    const priv = await api("GET", "/api/admin/privacy", null, cookie);
    check((await api("POST", "/api/admin/privacy/purge-phones", { confirm: "salah" }, cookie)).status === 400, "Hapus nomor WA butuh konfirmasi 'HAPUS'");
    const purge = await api("POST", "/api/admin/privacy/purge-phones", { confirm: "HAPUS" }, cookie);
    const after2 = await api("GET", "/api/admin/privacy", null, cookie);
    check(purge.data.cleared === priv.data.phones && after2.data.phones === 0 && (await api("POST", "/api/status/lookup", { phone: "081234567890" })).status === 404,
      `Setelah acara: ${purge.data.cleared} nomor WA dihapus, cek status lewat nomor tidak bisa lagi`);

    // keamanan dasar
    check((await api("GET", "/api/admin/summary")).status === 401, "API admin menolak tanpa login");
    const scanTok = (await api("POST", "/api/auth/login", { username: "scan-pintu1", password: "pintu12345", mode: "scanner" })).data.token;
    const r403 = await fetch(BASE + "/api/admin/summary", { headers: { Authorization: "Bearer " + scanTok } });
    check(r403.status === 403, "Akun scanner tidak bisa membuka API admin");
    check((await api("POST", "/api/auth/login", { username: "scan-pintu1", password: "pintu12345" })).status === 403, "Akun scanner tidak bisa masuk dashboard admin");
    const gke = (await api("GET", "/api/admin/participants?status=menunggu", null, cookie)).data[0];
    check((await fetch(BASE + `/api/qr/${gke.qr_token}.svg`)).status === 404, "QR peserta yang belum lunas tidak bisa diambil");
    const ses1 = (await api("GET", "/api/admin/sessions", null, cookie)).data[0];
    const syncUnpaid = await (await fetch(BASE + "/api/scanner/sync", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + scanTok }, body: JSON.stringify({ device_id: "uji", records: [{ local_id: "x1", participant_id: gke.id, session_id: ses1.id, scanned_at: new Date().toISOString(), method: "kode" }] }) })).json();
    check(syncUnpaid.rejected.length === 1 && !syncUnpaid.accepted.length, "Scan peserta yang belum lunas ditolak server saat sinkron");
    check((await api("PUT", "/api/admin/settings", { spotify_url: "javascript:alert(1)" }, cookie)).status === 400 && (await api("PUT", "/api/admin/settings", { music_url: "https://contoh.com/x.mp3" }, cookie)).data.music_url !== "https://contoh.com/x.mp3",
      "Tautan Spotify wajib https; alamat lagu hanya bisa dari unggahan");
    const many = await Promise.all(Array.from({ length: 12 }, () => api("POST", "/api/auth/login", { username: "AdMin", password: "tebakan-salah" })));
    check(many.some((r) => r.status === 429), "Tebak password ke satu akun dibatasi (per akun, bukan hanya per IP)");

    await camBrowser.close();
  } catch (e) {
    console.error(e);
    check(false, "Pengujian berhenti karena error: " + e.message);
  } finally {
    await browser.close();
    server.kill();
    const failed = results.filter((r) => !r[0]).length;
    if (errors.length) { console.log("\nError di konsol browser:"); errors.forEach((e) => console.log("  - " + e)); }
    console.log(`\n${results.length - failed}/${results.length} pemeriksaan lolos${errors.length ? `, ${errors.length} error konsol` : ""}.`);
    process.exit(failed || errors.length ? 1 : 0);
  }
})();
