(() => {
  const MAX_EDGE = 2560;
  const THUMB_EDGE = 960;
  const JPEG_QUALITY = 0.86;
  const THUMB_QUALITY = 0.8;
  const PASSTHROUGH_MAX = 3.5 * 1024 * 1024;
  const MAX_INPUT = 40 * 1024 * 1024;
  const MAX_BATCH = 30;

  const $ = (id) => document.getElementById(id);
  const state = {
    role: "guest",
    functions: [],
    suggested: "candid",
    selectedFunction: "mehendi",
    counts: {},
    albums: {},
    galleryFunction: "mehendi",
    lightbox: [],
    lightboxIndex: 0,
    featured: [],
    queue: [],
    uploading: false,
  };

  function album(id) {
    if (!state.albums[id]) {
      state.albums[id] = { photos: [], cursor: null, done: false, loading: false, loaded: false };
    }
    return state.albums[id];
  }

  function functionById(id) {
    return state.functions.find((item) => item.id === id) || null;
  }

  async function boot() {
    const params = new URLSearchParams(location.search);
    const code = params.get("code");
    if (code) {
      await postCode(code);
      params.delete("code");
      const query = params.toString();
      history.replaceState(null, "", location.pathname + (query ? `?${query}` : "") + location.hash);
    }
    let session;
    try {
      session = await fetch("/api/session", { cache: "no-store" }).then((response) => response.json());
    } catch {
      showGate("The album couldn't be reached. Check the wifi and try again.");
      return;
    }
    if (!session.authenticated) {
      showGate(session.configured === false ? "The hosts haven't opened the album yet." : "");
      return;
    }
    state.role = session.role;
    state.functions = session.functions || [];
    state.suggested = session.suggested || state.functions[0]?.id || "candid";
    state.selectedFunction = state.suggested;
    state.galleryFunction = state.suggested;
    const savedName = sessionStorage.getItem("ys-uploader");
    if (savedName) $("uploader-name").value = savedName;
    if (state.role === "admin") $("host-pill").hidden = false;
    renderUploadChips();
    renderTabs();
    $("splash").hidden = true;
    $("gate").hidden = true;
    $("app").hidden = false;
    const hash = location.hash.replace("#", "");
    showPanel(hash === "upload" || hash === "gallery" ? hash : "schedule", false);
  }

  function showGate(message) {
    $("splash").hidden = true;
    $("app").hidden = true;
    $("gate").hidden = false;
    $("gate-error").textContent = message || "";
    $("guest-code").focus();
  }

  async function postCode(code) {
    const response = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "That code isn't recognised.");
    return body;
  }

  $("gate-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    $("gate-error").textContent = "";
    try {
      await postCode($("guest-code").value);
      $("guest-code").value = "";
      await boot();
    } catch (error) {
      $("gate-error").textContent = error.message || "That code isn't recognised.";
    } finally {
      button.disabled = false;
    }
  });

  function showPanel(name, updateHash = true) {
    for (const panel of ["schedule", "upload", "gallery"]) {
      $(panel).hidden = panel !== name;
    }
    document.querySelectorAll(".nav button").forEach((button) => {
      button.setAttribute("aria-current", button.dataset.panel === name ? "page" : "false");
    });
    if (updateHash) history.replaceState(null, "", `#${name}`);
    if (name === "gallery") void openGallery();
    window.scrollTo(0, 0);
  }

  document.querySelectorAll("[data-panel]").forEach((button) => {
    button.addEventListener("click", () => showPanel(button.dataset.panel));
  });
  document.querySelectorAll("[data-panel-jump]").forEach((button) => {
    button.addEventListener("click", () => showPanel(button.dataset.panelJump));
  });
  document.querySelectorAll("[data-share]").forEach((button) => {
    button.addEventListener("click", () => {
      state.selectedFunction = button.dataset.share;
      renderUploadChips();
      showPanel("upload");
    });
  });
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      state.galleryFunction = button.dataset.view;
      showPanel("gallery");
    });
  });

  function renderUploadChips() {
    const row = $("upload-functions");
    row.replaceChildren();
    for (const item of state.functions) {
      const button = document.createElement("button");
      button.type = "button";
      button.role = "radio";
      button.setAttribute("aria-checked", item.id === state.selectedFunction ? "true" : "false");
      button.className = `chip ${item.id}${item.id === state.selectedFunction ? " is-active" : ""}`;
      button.textContent = chipLabel(item, false);
      button.addEventListener("click", () => {
        state.selectedFunction = item.id;
        renderUploadChips();
      });
      row.append(button);
    }
  }

  $("pick-library").addEventListener("change", (event) => takeFiles(event.target.files));
  $("pick-camera").addEventListener("change", (event) => takeFiles(event.target.files));
  $("uploader-name").addEventListener("change", (event) => {
    sessionStorage.setItem("ys-uploader", event.target.value.trim());
  });

  function takeFiles(fileList) {
    const incoming = Array.from(fileList || []);
    $("pick-library").value = "";
    $("pick-camera").value = "";
    if (!incoming.length) return;
    if (state.queue.length + incoming.length > MAX_BATCH) {
      setUploadStatus(`You can share up to ${MAX_BATCH} photos at a time.`);
      return;
    }
    $("view-uploaded").hidden = true;
    for (const file of incoming) {
      const item = {
        localId: crypto.randomUUID(),
        file,
        name: file.name || "Photo",
        status: "preparing",
        progress: 0,
        error: "",
        previewUrl: "",
        fullBlob: null,
        thumbBlob: null,
        width: null,
        height: null,
        passthrough: false,
      };
      state.queue.push(item);
    }
    renderQueue();
    void prepareQueue();
  }

  async function prepareQueue() {
    for (const item of state.queue) {
      if (item.status !== "preparing") continue;
      try {
        await prepareItem(item);
      } catch (error) {
        item.status = "error";
        item.error = error.message || "This photo couldn't be prepared.";
      }
      renderQueue();
    }
  }

  async function prepareItem(item) {
    const file = item.file;
    if (file.size > MAX_INPUT) throw new Error("This photo is too large to prepare on the phone.");
    if (!looksLikeImage(file)) throw new Error("Please choose a photo.");
    let source = null;
    try {
      source = await decodeFile(file);
    } catch {
      source = null;
    }
    if (!source) {
      if (isHeic(file) && file.size <= 12 * 1024 * 1024) {
        item.fullBlob = file;
        item.passthrough = true;
        item.vibrancy = 0.5;
        item.status = "ready";
        item.error = "Will upload the original HEIC file.";
        return;
      }
      throw new Error("This photo couldn't be read. Try a JPEG.");
    }
    try {
      const longEdge = Math.max(source.width, source.height);
      const scale = Math.min(1, MAX_EDGE / longEdge);
      item.width = Math.max(1, Math.round(source.width * scale));
      item.height = Math.max(1, Math.round(source.height * scale));
      const jpeg = isJpeg(file);
      item.vibrancy = vibrancyScore(source);
      const thumb = await canvasBlob(source, THUMB_EDGE, THUMB_QUALITY);
      item.thumbBlob = thumb;
      if (thumb) item.previewUrl = URL.createObjectURL(thumb);
      if (jpeg && longEdge <= MAX_EDGE && file.size <= PASSTHROUGH_MAX) {
        item.fullBlob = file;
      } else {
        const full = await canvasBlob(source, MAX_EDGE, JPEG_QUALITY);
        if (!full) throw new Error("This photo couldn't be resized.");
        item.fullBlob = jpeg && longEdge <= MAX_EDGE && full.size > file.size ? file : full;
      }
      item.status = "ready";
    } finally {
      if (source && typeof source.close === "function") source.close();
    }
  }

  function vibrancyScore(source) {
    const size = 48;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return 0.5;
    context.drawImage(source, 0, 0, size, size);
    let pixels;
    try {
      pixels = context.getImageData(0, 0, size, size).data;
    } catch {
      return 0.5;
    }
    let saturation = 0;
    let brightness = 0;
    const count = pixels.length / 4;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i] / 255;
      const g = pixels[i + 1] / 255;
      const b = pixels[i + 2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const light = (max + min) / 2;
      const delta = max - min;
      saturation += delta === 0 ? 0 : delta / (1 - Math.abs(2 * light - 1) || 1);
      brightness += light;
    }
    const meanSaturation = saturation / count;
    const meanBrightness = brightness / count;
    const brightnessFactor = 1 - Math.min(1, Math.abs(meanBrightness - 0.55) * 1.7);
    return Math.max(0, Math.min(1, meanSaturation * (0.35 + 0.65 * brightnessFactor)));
  }

  function deviceId() {
    const stored = localStorage.getItem("ys-device");
    if (stored && /^[0-9a-f-]{36}$/i.test(stored)) return stored;
    const created = crypto.randomUUID();
    localStorage.setItem("ys-device", created);
    return created;
  }

  function looksLikeImage(file) {
    if (/^image\//i.test(file.type)) return true;
    return /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name || "");
  }
  function isJpeg(file) {
    return /jpe?g$/i.test(file.type) || /\.jpe?g$/i.test(file.name || "");
  }
  function isHeic(file) {
    return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name || "");
  }

  async function decodeFile(file) {
    const attempts = [];
    if (typeof createImageBitmap === "function") {
      attempts.push(() => createImageBitmap(file, { imageOrientation: "from-image" }));
      attempts.push(() => createImageBitmap(file));
    }
    attempts.push(() => loadImageElement(file));
    let lastError = new Error("unreadable");
    for (const attempt of attempts) {
      try {
        return await attempt();
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  function loadImageElement(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("unreadable"));
      };
      image.src = url;
    });
  }

  function canvasBlob(source, maxEdge, quality) {
    const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return Promise.resolve(null);
    context.fillStyle = "#f6efe3";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, width, height);
    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality));
  }

  function renderQueue() {
    const list = $("queue");
    list.replaceChildren();
    for (const item of state.queue) {
      const li = document.createElement("li");
      if (item.previewUrl) {
        const img = document.createElement("img");
        img.src = item.previewUrl;
        img.alt = "";
        li.append(img);
      } else {
        const ph = document.createElement("div");
        ph.className = "ph";
        ph.textContent = item.passthrough ? "HEIC" : "…";
        li.append(ph);
      }
      const text = document.createElement("div");
      const name = document.createElement("p");
      name.className = "name";
      name.textContent = item.name;
      const meta = document.createElement("p");
      meta.className = "meta";
      meta.textContent = queueLabel(item);
      text.append(name, meta);
      li.append(text);
      if (!state.uploading && item.status !== "done") {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "remove";
        remove.textContent = "Remove";
        remove.addEventListener("click", () => removeQueued(item.localId));
        li.append(remove);
      }
      list.append(li);
    }
    const waiting = state.queue.some((item) => item.status === "preparing");
    const shareable = state.queue.filter((item) => item.fullBlob && item.status !== "done" && item.status !== "uploading").length;
    $("upload-button").disabled = state.uploading || waiting || shareable === 0;
    if (!state.uploading) {
      $("upload-button").textContent = shareable ? `Upload ${shareable} ${shareable === 1 ? "photo" : "photos"}` : "Upload photos";
      if (waiting) setUploadStatus("Preparing photos on your phone…");
      else if (shareable) setUploadStatus(`${shareable} ${shareable === 1 ? "photo" : "photos"} ready to share.`);
      else if (!state.queue.length) setUploadStatus("");
    }
  }

  function queueLabel(item) {
    if (item.status === "preparing") return "Preparing…";
    if (item.status === "uploading") return `Uploading ${Math.round(item.progress * 100)}%`;
    if (item.status === "done") return "Shared";
    if (item.status === "error" && !item.fullBlob) return item.error || "Couldn't prepare";
    if (item.passthrough) return item.error || "Ready";
    if (item.status === "error") return item.error || "Couldn't upload";
    return "Ready";
  }

  function removeQueued(localId) {
    const item = state.queue.find((entry) => entry.localId === localId);
    if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
    state.queue = state.queue.filter((entry) => entry.localId !== localId);
    renderQueue();
  }

  function setUploadStatus(message) {
    $("upload-status").textContent = message;
  }

  $("upload-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.uploading) return;
    const batch = state.queue.filter((item) => item.fullBlob && item.status !== "done");
    if (!batch.length) return;
    state.uploading = true;
    $("upload-button").disabled = true;
    $("upload-progress").hidden = false;
    const uploader = $("uploader-name").value.trim();
    sessionStorage.setItem("ys-uploader", uploader);
    let cursor = 0;
    let shared = 0;
    let failed = 0;
    let locked = false;
    const workers = Array.from({ length: Math.min(2, batch.length) }, async () => {
      while (cursor < batch.length && !locked) {
        const item = batch[cursor++];
        item.status = "uploading";
        item.progress = 0;
        renderQueue();
        try {
          const photo = await uploadItem(item, uploader);
          item.status = "done";
          item.progress = 1;
          shared += 1;
          noteUploaded(photo);
        } catch (error) {
          item.status = "error";
          item.error = error.message || "Upload failed";
          failed += 1;
          if (error.status === 401) {
            locked = true;
            showGate("Enter the guest code to keep sharing.");
            return;
          }
        }
        updateOverallProgress(batch);
        renderQueue();
      }
    });
    await Promise.all(workers);
    state.uploading = false;
    $("upload-progress").hidden = true;
    renderQueue();
    if (shared && !failed) {
      setUploadStatus(shared === 1 ? "Added to the album." : `Added ${shared} photos to the album.`);
      $("view-uploaded").hidden = false;
    } else if (shared) {
      setUploadStatus(`Shared ${shared}. ${failed} still need another try.`);
      $("view-uploaded").hidden = false;
    } else {
      setUploadStatus("Nothing was uploaded. Please try again.");
    }
  });

  function updateOverallProgress(batch) {
    const value = batch.reduce((sum, item) => sum + (item.status === "done" ? 1 : item.progress), 0) / batch.length;
    $("upload-progress-bar").style.width = `${Math.round(value * 100)}%`;
    const done = batch.filter((item) => item.status === "done" || (item.status === "error" && item.progress > 0)).length;
    setUploadStatus(`Sharing photos… ${Math.min(batch.length, done + 1)} of ${batch.length}`);
  }

  function uploadItem(item, uploader) {
    const form = new FormData();
    form.set("functionId", state.selectedFunction);
    if (uploader) form.set("uploader", uploader);
    if (item.width) form.set("width", String(item.width));
    if (item.height) form.set("height", String(item.height));
    const filename = item.passthrough ? item.name || "photo.heic" : "photo.jpg";
    form.set("file", item.fullBlob, filename);
    form.set("vibrancy", String(Number.isFinite(item.vibrancy) ? item.vibrancy : 0.5));
    if (item.thumbBlob) form.set("thumb", item.thumbBlob, "thumb.jpg");
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/photos");
      xhr.upload.onprogress = (progress) => {
        if (progress.lengthComputable) {
          item.progress = progress.loaded / progress.total;
          updateOverallProgress(state.queue.filter((entry) => entry.fullBlob && entry.status !== "ready"));
          renderQueue();
        }
      };
      xhr.onload = () => {
        let body = {};
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          body = {};
        }
        if (xhr.status >= 200 && xhr.status < 300 && body.photo) resolve(body.photo);
        else {
          const error = new Error(body.error || "Upload failed");
          error.status = xhr.status;
          reject(error);
        }
      };
      xhr.onerror = () => reject(new Error("The network dropped the upload. Please try again."));
      xhr.send(form);
    });
  }

  $("view-uploaded").addEventListener("click", () => {
    state.galleryFunction = state.selectedFunction;
    showPanel("gallery");
  });

  function noteUploaded(photo) {
    normalizePhoto(photo);
    state.counts[photo.functionId] = (state.counts[photo.functionId] || 0) + 1;
    const bucket = state.albums[photo.functionId];
    if (bucket?.loaded) bucket.photos.unshift(photo);
    renderTabs();
    if (state.galleryFunction === photo.functionId && bucket?.loaded) renderGrid();
  }

  function renderTabs() {
    const row = $("function-tabs");
    row.replaceChildren();
    for (const item of state.functions) {
      const button = document.createElement("button");
      button.type = "button";
      button.role = "tab";
      button.className = `chip ${item.id}`;
      button.setAttribute("aria-selected", item.id === state.galleryFunction ? "true" : "false");
      button.textContent = chipLabel(item, true);
      const count = state.counts[item.id] || 0;
      if (count) {
        const badge = document.createElement("span");
        badge.className = "count";
        badge.textContent = String(count);
        button.append(badge);
      }
      button.addEventListener("click", () => {
        state.galleryFunction = item.id;
        renderTabs();
        void openGallery();
      });
      row.append(button);
    }
  }

  const MOOD = {
    mehendi: "💚",
    haldi: "💛",
    sangeet: "🌙",
    chandan: "🌿",
    baraat: "🥁",
    varmala: "🌸",
    pheras: "🔥",
    dinner: "🪔",
    candid: "✨",
  };

  function chipLabel(item, short) {
    const name = short ? shortLabel(item.label) : item.label;
    return `${MOOD[item.id] || ""} ${name}`.trim();
  }

  function shortLabel(label) {
    if (label.startsWith("Sundowner")) return "Sangeet";
    if (label.startsWith("Ghurchadi")) return "Baraat";
    if (label.startsWith("Candid")) return "Candid";
    if (label.startsWith("Chandan")) return "Chandan";
    if (label.startsWith("Mehendi")) return "Mehendi";
    return label;
  }

  function normalizePhoto(photo) {
    photo.likeCount = Number(photo.likeCount) || 0;
    photo.vibrancy = Number.isFinite(Number(photo.vibrancy)) ? Number(photo.vibrancy) : 0.5;
    photo.liked = Boolean(photo.liked);
    photo.pinned = Boolean(photo.pinned);
    return photo;
  }

  function heartLabel(photo) {
    return `${photo.liked ? "♥" : "♡"} ${photo.likeCount}`;
  }

  function photosNamed(id) {
    const found = [];
    for (const bucket of Object.values(state.albums)) {
      for (const photo of bucket.photos) if (photo.id === id) found.push(photo);
    }
    for (const photo of state.featured) if (photo.id === id) found.push(photo);
    for (const photo of state.lightbox) if (photo.id === id) found.push(photo);
    return found;
  }

  async function loadFeatured() {
    const id = state.galleryFunction;
    const params = new URLSearchParams({ function: id, device: deviceId() });
    try {
      const response = await fetch(`/api/photos/featured?${params}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Featured photos could not be loaded.");
      if (state.galleryFunction !== id) return;
      state.featured = (body.photos || []).map(normalizePhoto);
    } catch {
      if (state.galleryFunction === id) state.featured = [];
    }
    if (state.galleryFunction === id) renderFeatured();
  }

  function renderFeatured() {
    const strip = $("featured");
    const row = $("featured-row");
    row.replaceChildren();
    if (!state.featured.length) {
      strip.hidden = true;
      return;
    }
    strip.hidden = false;
    for (const photo of state.featured) {
      const card = document.createElement("article");
      card.className = "featured-card";
      const open = document.createElement("button");
      open.type = "button";
      open.className = "featured-open";
      const label = functionById(photo.functionId)?.label || "Photo";
      open.setAttribute("aria-label", `View featured ${label} photo`);
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.src = photo.hasThumb ? `/api/photos/${photo.id}/thumb` : `/api/photos/${photo.id}/full`;
      open.append(img);
      open.addEventListener("click", () => openPhoto(photo));
      const meta = document.createElement("div");
      meta.className = "featured-meta";
      const tag = document.createElement("span");
      tag.className = "featured-tag";
      tag.textContent = shortLabel(label);
      const like = likeButton(photo);
      meta.append(tag, like);
      card.append(open, meta);
      row.append(card);
    }
  }

  function likeButton(photo) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = photo.liked ? "heart is-liked" : "heart";
    button.setAttribute("aria-pressed", photo.liked ? "true" : "false");
    button.setAttribute("aria-label", photo.liked ? "Remove your like" : "Like this photo");
    button.textContent = heartLabel(photo);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      void toggleLike(photo);
    });
    return button;
  }

  async function toggleLike(photo) {
    const copies = photosNamed(photo.id);
    const previous = copies.map((item) => ({ item, liked: item.liked, likeCount: item.likeCount }));
    const optimistic = !photo.liked;
    const optimisticCount = Math.max(0, photo.likeCount + (optimistic ? 1 : -1));
    for (const item of copies) {
      item.liked = optimistic;
      item.likeCount = optimisticCount;
    }
    renderGrid();
    renderFeatured();
    renderLightbox();
    try {
      const response = await fetch(`/api/photos/${photo.id}/like`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: deviceId() }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401) {
        showGate("Enter the guest code to keep sharing.");
        throw new Error("locked");
      }
      if (!response.ok) throw new Error(body.error || "The like could not be saved.");
      for (const item of photosNamed(photo.id)) {
        item.liked = Boolean(body.liked);
        item.likeCount = Number(body.likeCount) || 0;
      }
      void loadFeatured();
    } catch {
      for (const snap of previous) {
        snap.item.liked = snap.liked;
        snap.item.likeCount = snap.likeCount;
      }
    }
    renderGrid();
    renderFeatured();
    renderLightbox();
  }

  function openPhoto(photo) {
    const bucket = album(photo.functionId);
    const index = bucket.photos.findIndex((item) => item.id === photo.id);
    if (index >= 0) {
      openLightbox(index);
      return;
    }
    state.lightbox = [photo];
    state.lightboxIndex = 0;
    renderLightbox();
    $("lightbox").showModal();
  }

  async function openGallery() {
    renderTabs();
    void loadFeatured();
    if (!Object.keys(state.counts).length) {
      try {
        const body = await fetch("/api/photos/counts", { cache: "no-store" }).then((response) => response.json());
        state.counts = body.counts || {};
        renderTabs();
      } catch {
        $("gallery-status").textContent = "The album couldn't be reached.";
      }
    }
    await loadPhotos(false);
  }

  async function loadPhotos(more) {
    const id = state.galleryFunction;
    const bucket = album(id);
    if (bucket.loading || (bucket.loaded && !more) || (more && bucket.done)) {
      renderGrid();
      return;
    }
    bucket.loading = true;
    $("gallery-status").textContent = bucket.photos.length ? "" : "Gathering photos…";
    const params = new URLSearchParams({ function: id, device: deviceId() });
    if (more && bucket.cursor) params.set("cursor", bucket.cursor);
    try {
      const response = await fetch(`/api/photos?${params}`, { cache: "no-store" });
      const body = await response.json();
      if (response.status === 401) {
        showGate("Enter the guest code to view the album.");
        return;
      }
      if (!response.ok) throw new Error(body.error || "The album couldn't be loaded.");
      if (state.galleryFunction !== id) return;
      const incoming = (body.photos || []).map(normalizePhoto);
      bucket.photos = more ? bucket.photos.concat(incoming) : incoming;
      bucket.cursor = body.nextCursor;
      bucket.done = !body.nextCursor;
      bucket.loaded = true;
      $("gallery-status").textContent = "";
    } catch (error) {
      $("gallery-status").textContent = error.message || "The album couldn't be loaded.";
    } finally {
      bucket.loading = false;
      if (state.galleryFunction === id) renderGrid();
    }
  }

  function renderGrid() {
    const bucket = album(state.galleryFunction);
    const grid = $("photo-grid");
    grid.replaceChildren();
    $("load-more").hidden = bucket.done || !bucket.photos.length;
    if (!bucket.photos.length && bucket.loaded) {
      const empty = document.createElement("div");
      empty.className = "empty";
      const title = document.createElement("strong");
      title.textContent = "No photos yet";
      const text = document.createElement("p");
      const fn = functionById(state.galleryFunction);
      text.textContent = fn ? `Be the first to share a moment from ${fn.label}.` : "Be the first to share a moment.";
      empty.append(title, text);
      grid.append(empty);
      return;
    }
    bucket.photos.forEach((photo, index) => {
      const tile = document.createElement("article");
      tile.className = "tile";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tile-open";
      const label = functionById(photo.functionId)?.label || "photo";
      button.setAttribute("aria-label", photo.uploader ? `View ${label} photo from ${photo.uploader}` : `View ${label} photo`);
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      const src = photo.hasThumb ? `/api/photos/${photo.id}/thumb` : `/api/photos/${photo.id}/full`;
      img.src = src;
      img.addEventListener("error", () => {
        const missing = document.createElement("div");
        missing.className = "missing";
        missing.textContent = "Tap to open";
        button.replaceChildren(missing);
      });
      button.append(img);
      button.addEventListener("click", () => openLightbox(index));
      tile.append(button, likeButton(photo));
      grid.append(tile);
    });
  }

  $("load-more").addEventListener("click", () => void loadPhotos(true));

  function openLightbox(index) {
    state.lightbox = album(state.galleryFunction).photos.slice();
    state.lightboxIndex = index;
    renderLightbox();
    $("lightbox").showModal();
  }

  function renderLightbox() {
    const photo = state.lightbox[state.lightboxIndex];
    const dialog = $("lightbox");
    if (!photo) {
      dialog.close();
      return;
    }
    const fn = functionById(photo.functionId);
    const bits = [fn?.label || "Photo"];
    if (photo.uploader) bits.push(photo.uploader);
    bits.push(formatWhen(photo.createdAt));
    $("lightbox-caption").textContent = bits.join(" · ");
    const image = $("lightbox-image");
    const fallback = $("lightbox-fallback");
    fallback.hidden = true;
    image.hidden = false;
    image.alt = bits.join(", ");
    image.onerror = () => {
      image.hidden = true;
      fallback.hidden = false;
    };
    image.src = `/api/photos/${photo.id}/full`;
    const download = $("lightbox-download");
    download.href = `/api/photos/${photo.id}/full?download=1`;
    download.setAttribute("download", "");
    const like = $("lightbox-like");
    like.className = photo.liked ? "heart is-liked" : "heart";
    like.setAttribute("aria-pressed", photo.liked ? "true" : "false");
    like.textContent = heartLabel(photo);
    const pin = $("lightbox-pin");
    pin.hidden = state.role !== "admin";
    pin.textContent = photo.pinned ? "Unpin" : "Pin";
    $("lightbox-delete").hidden = state.role !== "admin";
    $("lightbox-prev").disabled = state.lightboxIndex === 0;
    $("lightbox-next").disabled = state.lightboxIndex >= state.lightbox.length - 1;
  }

  function formatWhen(ms) {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(ms));
  }

  function stepLightbox(delta) {
    const next = state.lightboxIndex + delta;
    if (next < 0 || next >= state.lightbox.length) return;
    state.lightboxIndex = next;
    renderLightbox();
  }

  $("lightbox-prev").addEventListener("click", () => stepLightbox(-1));
  $("lightbox-next").addEventListener("click", () => stepLightbox(1));
  $("lightbox-like").addEventListener("click", () => {
    const photo = state.lightbox[state.lightboxIndex];
    if (photo) void toggleLike(photo);
  });
  $("lightbox-pin").addEventListener("click", async () => {
    const photo = state.lightbox[state.lightboxIndex];
    if (!photo) return;
    const response = await fetch(`/api/photos/${photo.id}/pin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pinned: !photo.pinned }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return;
    for (const item of photosNamed(photo.id)) item.pinned = Boolean(body.pinned);
    renderLightbox();
    void loadFeatured();
  });
  $("lightbox-close").addEventListener("click", () => $("lightbox").close());
  $("lightbox").addEventListener("click", (event) => {
    if (event.target === $("lightbox")) $("lightbox").close();
  });
  $("lightbox").addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") stepLightbox(-1);
    if (event.key === "ArrowRight") stepLightbox(1);
  });

  let touchStartX = 0;
  $("lightbox").addEventListener("touchstart", (event) => {
    touchStartX = event.changedTouches[0]?.clientX ?? 0;
  }, { passive: true });
  $("lightbox").addEventListener("touchend", (event) => {
    const delta = (event.changedTouches[0]?.clientX ?? 0) - touchStartX;
    if (delta > 48) stepLightbox(-1);
    if (delta < -48) stepLightbox(1);
  }, { passive: true });

  $("lightbox-delete").addEventListener("click", async () => {
    const photo = state.lightbox[state.lightboxIndex];
    if (!photo || !confirm("Remove this photo from the album?")) return;
    const response = await fetch(`/api/photos/${photo.id}`, { method: "DELETE" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      $("lightbox-caption").textContent = body.error || "The photo could not be removed.";
      return;
    }
    const bucket = album(photo.functionId);
    bucket.photos = bucket.photos.filter((item) => item.id !== photo.id);
    state.counts[photo.functionId] = Math.max(0, (state.counts[photo.functionId] || 1) - 1);
    state.lightbox = state.lightbox.filter((item) => item.id !== photo.id);
    if (state.lightboxIndex >= state.lightbox.length) state.lightboxIndex = Math.max(0, state.lightbox.length - 1);
    renderTabs();
    renderGrid();
    state.featured = state.featured.filter((item) => item.id !== photo.id);
    renderFeatured();
    if (!state.lightbox.length) $("lightbox").close();
    else renderLightbox();
  });

  $("logout").addEventListener("click", async () => {
    await fetch("/api/logout", { method: "POST" });
    sessionStorage.removeItem("ys-uploader");
    location.hash = "";
    location.reload();
  });

  void boot();
})();
