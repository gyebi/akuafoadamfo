const  GEO_API_URL = "https://geocoding-api.open-meteo.com/v1/search";

const FORECAST_API_URL = "https://api.open-meteo.com/v1/forecast";
const REQUEST_TIMEOUT_MS = 12000;
const GHANA_LOCAL_AREAS_PATH = "assets/ghana-districts.json";
//crop rules 

const cropRules = {
  maize: {
    minRain: 40,        // mm in next 10 days
    minRainyDays: 3,
    maxDrySpell: 4
  },
  rice: {
    minRain: 60,
    minRainyDays: 5,
    maxDrySpell: 2
  },
  cassava: {
    minRain: 25,
    minRainyDays: 2,
    maxDrySpell: 5
  }
};


// ===== Screen elements =====
const screenInput = document.getElementById("screen-input");
const screenOverview = document.getElementById("screen-overview");
const screenRecommendation = document.getElementById("screen-recommendation");

const rainTotalEl = document.getElementById("rainTotal");
const rainyDaysEl = document.getElementById("rainyDays");
const maxDrySpellEl = document.getElementById("maxDrySpell");

const decisionCard = document.getElementById("decisionCard");
const decisionTitle = document.getElementById("decisionTitle");
const decisionReason = document.getElementById("decisionReason");

const expTotalRain = document.getElementById("expTotalRain");
const expRainyDays = document.getElementById("expRainyDays");
const expDrySpell = document.getElementById("expDrySpell");
const akanCard = document.getElementById("akanCard");
const akanText = document.getElementById("akanText");
const voiceStatusText = document.getElementById("voiceStatusText");


// ===== Buttons =====
const checkBtn = document.getElementById("checkBtn");
const backBtn = document.getElementById("backBtn");
const toRecommendationBtn = document.getElementById("toRecommendationBtn");
const backToOverviewBtn = document.getElementById("backToOverviewBtn");
const restartBtn = document.getElementById("restartBtn");
const translateSpeakBtn = document.getElementById("translateSpeakBtn");
const stopSpeakBtn = document.getElementById("stopSpeakBtn");
const checkTownBtn = document.getElementById("checkTownBtn");
const gpsBtn = document.getElementById("gpsBtn");

let currentDecision = null;
let currentAudio = null;
let ghanaLocalAreas = [];
let ghanaLocalAreaSet = new Set();
let ghanaLocalAreasPromise = null;
let townSuggestionMap = new Map();
let townSuggestionsEl = null;
let townInputDebounceId = null;
let gpsModeEnabled = false;
let gpsCoordinates = null;

const AKAN_DECISIONS = {
  good: {
    title: "Dua Seesei",
    reason: "Nsuo be tɔ, nna awia bebo  agu so yiye ko so na dua."
  },
  wait: {
    title: "Twɛn Nna Kakra",
    reason: "Osuo no reba, nanso aduaba da no nyinaa nnya mmɔden paa."
  },
  bad: {
    title: "Nnua Da",
    reason: "Osuo no sua anaa owia nna no dɔɔso ma adua ho yɛ hu."
  }
};

const AKAN_AUDIO_BY_STATUS = {
  good: "assets/akan-audio/plant-now.mp3",
  wait: "assets/akan-audio/wait-few-days.mp3",
  bad: "assets/akan-audio/do-not-plant-yet.mp3"
};

// ===== Helper: show only one screen =====
function showScreen(screenToShow) {
  screenInput.classList.add("hidden");
  screenOverview.classList.add("hidden");
  screenRecommendation.classList.add("hidden");

  screenToShow.classList.remove("hidden");
}


function isValidTown(text) {
  return /^[A-Za-zÀ-ÖØ-öø-ÿ .'-]{2,60}$/.test(text);
}

function setStatus(message, state = "neutral") {
  statusText.textContent = message;
  statusText.classList.remove("status-info", "status-error", "status-success");
  if (state === "info") {
    statusText.classList.add("status-info");
  } else if (state === "error") {
    statusText.classList.add("status-error");
  } else if (state === "success") {
    statusText.classList.add("status-success");
  }
}

function setCheckingState(isChecking) {
  checkBtn.disabled = isChecking;
  checkBtn.textContent = isChecking ? "Checking..." : "Check planting conditions";
}

function setTownCheckingState(isChecking) {
  checkTownBtn.disabled = isChecking;
  checkTownBtn.textContent = isChecking ? "Checking..." : "Check town";
}

function formatCoordinate(value) {
  return Number(value).toFixed(5);
}

function setManualInputsDisabled(disabled) {
  countrySelect.disabled = disabled;
  townInput.disabled = disabled;
  checkTownBtn.disabled = disabled;
  cropSelect.disabled = disabled;
}

function setGpsMode(enabled, coords = null) {
  gpsModeEnabled = enabled;
  gpsCoordinates = enabled ? coords : null;
  setManualInputsDisabled(enabled);

  if (enabled && coords) {
    gpsBtn.textContent = `GPS: ${formatCoordinate(coords.latitude)}, ${formatCoordinate(coords.longitude)} (tap to reset)`;
  } else {
    gpsBtn.textContent = "Use GPS location";
  }
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

function toAppError(error, fallbackCode, fallbackMessage) {
  if (error && error.code) {
    return error;
  }

  if (error && error.name === "AbortError") {
    const timeoutError = new Error("Request timed out");
    timeoutError.code = "REQUEST_TIMEOUT";
    return timeoutError;
  }

  const appError = new Error(fallbackMessage);
  appError.code = fallbackCode;
  return appError;
}

function getStatusMessageForError(error) {
  switch (error.code) {
    case "COUNTRY_REQUIRED":
      return "Please select a country.";
    case "TOWN_REQUIRED":
      return "Please enter a town or city.";
    case "TOWN_INVALID":
      return "Town/city must use letters, spaces, apostrophes, hyphens, or periods only.";
    case "GEO_NOT_FOUND":
      return "Town/city not found in the selected country.";
    case "GH_LOCAL_AREA_NOT_FOUND":
      return "No exact Ghana area match. Select a closest option in the town field.";
    case "REQUEST_TIMEOUT":
      return "The request timed out. Check your internet and try again.";
    case "FORECAST_INVALID":
      return "Rainfall data is unavailable for this location right now.";
    default:
      return "Could not fetch data right now. Please try again.";
  }
}

function normalizeLookupText(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function ensureGhanaLocalAreasLoaded() {
  if (ghanaLocalAreas.length > 0) {
    return;
  }

  if (!ghanaLocalAreasPromise) {
    ghanaLocalAreasPromise = fetch(GHANA_LOCAL_AREAS_PATH)
      .then((response) => {
        if (!response.ok) {
          throw new Error("Failed to load Ghana local areas");
        }
        return response.json();
      })
      .then((areas) => {
        ghanaLocalAreas = Array.isArray(areas) ? areas : [];
        ghanaLocalAreaSet = new Set(ghanaLocalAreas.map(normalizeLookupText));
      });
  }

  await ghanaLocalAreasPromise;
}

function ensureTownSuggestionsList() {
  if (townSuggestionsEl) {
    return;
  }

  townSuggestionsEl = document.createElement("datalist");
  townSuggestionsEl.id = "townSuggestions";
  document.body.appendChild(townSuggestionsEl);
}

function clearTownSuggestions() {
  townSuggestionMap.clear();
  if (townSuggestionsEl) {
    townSuggestionsEl.innerHTML = "";
  }
  townInput.removeAttribute("list");
}

function showTownSuggestions(options) {
  ensureTownSuggestionsList();
  townSuggestionMap.clear();
  townSuggestionsEl.innerHTML = "";

  options.forEach((name) => {
    townSuggestionMap.set(name.toLowerCase(), name);
    const option = document.createElement("option");
    option.value = name;
    townSuggestionsEl.appendChild(option);
  });

  townInput.setAttribute("list", "townSuggestions");
}

function getSelectedTownSuggestion(townText) {
  if (!townText) {
    return null;
  }
  return townSuggestionMap.get(townText.toLowerCase()) || null;
}

function getClosestGhanaAreaMatches(input, maxMatches = 8) {
  const query = normalizeLookupText(input);
  if (!query) {
    return [];
  }

  const startsWith = [];
  const includes = [];

  ghanaLocalAreas.forEach((area) => {
    const normalized = normalizeLookupText(area);
    if (normalized.startsWith(query)) {
      startsWith.push(area);
    } else if (normalized.includes(query)) {
      includes.push(area);
    }
  });

  return [...startsWith, ...includes].slice(0, maxMatches);
}

async function updateTownSuggestionsFromTyping() {
  const countryCode = countrySelect.value;
  const town = townInput.value.trim();

  if (!town || town.length < 2) {
    clearTownSuggestions();
    return;
  }

  if (!isValidTown(town)) {
    clearTownSuggestions();
    return;
  }

  if (countryCode !== "GH") {
    clearTownSuggestions();
    return;
  }

  try {
    await ensureGhanaLocalAreasLoaded();
    const closest = getClosestGhanaAreaMatches(town);

    if (closest.length > 0) {
      showTownSuggestions(closest);
    } else {
      clearTownSuggestions();
    }
  } catch {
    clearTownSuggestions();
  }
}

function mapGeoLocation(location) {
  return {
    latitude: location.latitude,
    longitude: location.longitude,
    name: location.name,
    country: location.country,
    admin2: location.admin2 || ""
  };
}

async function fetchGeocodeCandidates(query, countryCode, count = 10) {
  const geocodingUrl =
    `${GEO_API_URL}?name=${encodeURIComponent(query)}&count=${count}` +
    `&countryCode=${encodeURIComponent(countryCode)}`;

  const response = await fetchWithTimeout(geocodingUrl);
  if (!response.ok) {
    const geoHttpError = new Error("Geocoding request failed");
    geoHttpError.code = "GEO_HTTP";
    throw geoHttpError;
  }

  const data = await response.json();
  if (!data.results || data.results.length === 0) {
    return [];
  }

  return data.results.map(mapGeoLocation);
}

async function getCoordinates(city, countryCode) {
  try {
    const normalizedInput = normalizeLookupText(city);
    let candidates = await fetchGeocodeCandidates(city, countryCode);

    if (countryCode === "GH" && candidates.length === 0) {
      const baseName = city.replace(/\b(East|West|North|South)\b/gi, "").trim();
      if (baseName && normalizeLookupText(baseName) !== normalizedInput) {
        const fallbackQueries = [baseName, `Big ${baseName}`, `New ${baseName}`];
        for (const fallbackQuery of fallbackQueries) {
          candidates = await fetchGeocodeCandidates(fallbackQuery, countryCode);
          if (candidates.length > 0) {
            break;
          }
        }
      }
    }

    if (candidates.length === 0) {
      const geoNotFoundError = new Error("Location not found");
      geoNotFoundError.code = "GEO_NOT_FOUND";
      throw geoNotFoundError;
    }

    if (countryCode === "GH") {
      const admin2Match = candidates.find((candidate) =>
        normalizeLookupText(candidate.admin2) === normalizedInput
      );
      if (admin2Match) {
        return admin2Match;
      }
    }

    const nameMatch = candidates.find((candidate) =>
      normalizeLookupText(candidate.name) === normalizedInput
    );
    if (nameMatch) {
      return nameMatch;
    }

    return candidates[0];

  } catch (error) {
    throw toAppError(error, "GEO_UNKNOWN", "Unable to resolve location");
  }
}


function drawRainChart(rainArray) {
  const chartArea = document.getElementById("chartArea");
  chartArea.innerHTML = ""; // clear old bars

  const maxRain = Math.max(...rainArray, 5); // avoid division by zero

  rainArray.forEach(mm => {
    const bar = document.createElement("div");
    bar.classList.add("rain-bar");

    const heightPercent = (mm / maxRain) * 100;
    bar.style.height = `${heightPercent}%`;

    if (mm > 1) {
      bar.classList.add("rainy");
    } else {
      bar.classList.add("dry");
    }

    chartArea.appendChild(bar);
  });
}


function analyzeRainfall(rainArray) {
  let totalRain = 0;
  let rainyDays = 0;
  let maxDrySpell = 0;
  let currentDrySpell = 0;

  rainArray.forEach(mm => {
    totalRain += mm;

    if (mm > 1) {
      rainyDays++;
      currentDrySpell = 0;
    } else {
      currentDrySpell++;
      maxDrySpell = Math.max(maxDrySpell, currentDrySpell);
    }
  });

  return {
    totalRain: Math.round(totalRain),
    rainyDays,
    maxDrySpell
  };
}

function getPlantingDecision(stats, crop) {
  const rules = cropRules[crop];

  if (
    stats.totalRain >= rules.minRain &&
    stats.rainyDays >= rules.minRainyDays &&
    stats.maxDrySpell <= rules.maxDrySpell
  ) {
    return {
      status: "good",
      title: "PLANT NOW",
      reason: "Rainfall and dry spells are within safe limits."
    };
  }

  if (
    stats.totalRain >= rules.minRain * 0.7 &&
    stats.maxDrySpell <= rules.maxDrySpell + 2
  ) {
    return {
      status: "wait",
      title: "WAIT A FEW DAYS",
      reason: "Rainfall is expected, but conditions are not yet stable."
    };
  }

  return {
    status: "bad",
    title: "DO NOT PLANT YET",
    reason: "Rainfall is insufficient or dry spells are too long."
  };
}

function buildAkanRecommendation(decision, stats) {
  const akanDecision = AKAN_DECISIONS[decision.status] || AKAN_DECISIONS.bad;

  return (
    `${akanDecision.title}. ${akanDecision.reason} ` +
    `Osuo nyinaa: ${stats.totalRain} milimita. ` +
    `Osutɔ nna: ${stats.rainyDays}. ` +
    `Owia nna a ɛtoatoa so sen biara: ${stats.maxDrySpell}.`
  );
}

function setVoiceStatus(message, state = "neutral") {
  voiceStatusText.textContent = message;
  voiceStatusText.classList.remove("status-info", "status-error", "status-success");

  if (state === "info") {
    voiceStatusText.classList.add("status-info");
  } else if (state === "error") {
    voiceStatusText.classList.add("status-error");
  } else if (state === "success") {
    voiceStatusText.classList.add("status-success");
  }
}

function setSpeakingState(speaking) {
  translateSpeakBtn.disabled = speaking;
  translateSpeakBtn.textContent = speaking ? "Speaking..." : "Translate & Speak (Akan)";
  stopSpeakBtn.classList.toggle("hidden", !speaking);
}

function getPreferredVoice() {
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) {
    return null;
  }

  return (
    voices.find((voice) => /^ak\b/i.test(voice.lang)) ||
    voices.find((voice) => /twi/i.test(voice.lang)) ||
    voices.find((voice) => /(ghana|akan|twi)/i.test(voice.name)) ||
    voices.find((voice) => /^en\b/i.test(voice.lang)) ||
    voices[0]
  );
}

function stopSpeech() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }

  if (!("speechSynthesis" in window)) {
    setSpeakingState(false);
    return;
  }

  window.speechSynthesis.cancel();
  setSpeakingState(false);
}

async function playRecordedAkanAudio(status) {
  const audioPath = AKAN_AUDIO_BY_STATUS[status];
  if (!audioPath) {
    throw new Error("No Akan audio path configured");
  }

  stopSpeech();
  setSpeakingState(true);
  setVoiceStatus("Loading recorded Akan voice...", "info");

  const audio = new Audio(audioPath);
  currentAudio = audio;

  await new Promise((resolve, reject) => {
    audio.oncanplaythrough = () => resolve();
    audio.onerror = () => reject(new Error("Akan recording is missing or unreadable"));
    audio.load();
  });

  audio.onended = () => {
    currentAudio = null;
    setSpeakingState(false);
    setVoiceStatus("Recorded Akan playback completed.", "success");
  };

  audio.onerror = () => {
    currentAudio = null;
    setSpeakingState(false);
    setVoiceStatus("Could not play recorded Akan audio.", "error");
  };

  await audio.play();
  setVoiceStatus("Playing recorded Akan voice.", "success");
}

function speakAkanBrowserFallback(text) {
  if (!("speechSynthesis" in window)) {
    setVoiceStatus("Recorded audio is missing and browser voice is unavailable.", "error");
    return;
  }

  stopSpeech();

  const utterance = new SpeechSynthesisUtterance(text);
  const preferredVoice = getPreferredVoice();

  if (preferredVoice) {
    utterance.voice = preferredVoice;
    utterance.lang = preferredVoice.lang;
  } else {
    utterance.lang = "ak-GH";
  }

  utterance.rate = 0.95;
  utterance.pitch = 1;

  utterance.onstart = () => {
    setSpeakingState(true);
    setVoiceStatus("Recorded audio missing. Using closest device voice.", "info");
  };

  utterance.onend = () => {
    setSpeakingState(false);
  };

  utterance.onerror = () => {
    setSpeakingState(false);
    setVoiceStatus("Browser voice playback failed. Please try again.", "error");
  };

  window.speechSynthesis.speak(utterance);
}


// ===== Navigation logic =====

// Input → Overview
checkBtn.addEventListener("click", async() => {
  const countryCode = countrySelect.value;
  const countryName = countrySelect.options[countrySelect.selectedIndex]?.text || "";
  let town = townInput.value.trim();
  const selectedTownSuggestion = getSelectedTownSuggestion(town);
  const crop = cropSelect.value;

  if (gpsModeEnabled) {
    if (!gpsCoordinates) {
      setStatus("GPS coordinates are not available. Tap Use GPS location again.", "error");
      return;
    }

    setCheckingState(true);
    setStatus("Using GPS coordinates...", "info");
    try {
      const coords = {
        latitude: gpsCoordinates.latitude,
        longitude: gpsCoordinates.longitude,
        name: "GPS Location",
        country: "",
        admin2: ""
      };

      overviewTitle.textContent =
        `${crop.toUpperCase()} – GPS (${formatCoordinate(coords.latitude)}, ${formatCoordinate(coords.longitude)})`;

      setStatus("Fetching rainfall data...", "info");

      const rainArray = await getRainForecast(
        coords.latitude,
        coords.longitude
      );

      const stats = analyzeRainfall(rainArray);

      rainTotalEl.textContent = `${stats.totalRain} mm`;
      rainyDaysEl.textContent = stats.rainyDays;
      maxDrySpellEl.textContent = stats.maxDrySpell;

      drawRainChart(rainArray);

      window.selectedLocation = coords;
      window.selectedCrop = crop;
      window.rainStats = stats;
      window.dailyRain = rainArray;

      setStatus("");
      showScreen(screenOverview);
    } catch (error) {
      setStatus(getStatusMessageForError(error), "error");
    } finally {
      setCheckingState(false);
    }

    return;
  }

  if (!countryCode) {
    setStatus(getStatusMessageForError({ code: "COUNTRY_REQUIRED" }), "error");
    return;
  }

  if (!town) {
    setStatus(getStatusMessageForError({ code: "TOWN_REQUIRED" }), "error");
    return;
  }

  if (!selectedTownSuggestion && !isValidTown(town)) {
    setStatus(getStatusMessageForError({ code: "TOWN_INVALID" }), "error");
    return;
  }

  setCheckingState(true);
  setStatus("Finding location...", "info");

  try {
    if (countryCode === "GH") {
      await ensureGhanaLocalAreasLoaded();
      const selectedOrTypedTown = selectedTownSuggestion || town;
      const normalizedTown = normalizeLookupText(selectedOrTypedTown);

      if (!ghanaLocalAreaSet.has(normalizedTown)) {
        const closest = getClosestGhanaAreaMatches(selectedOrTypedTown);
        if (closest.length > 0) {
          showTownSuggestions(closest);
        } else {
          clearTownSuggestions();
        }
        setStatus(getStatusMessageForError({ code: "GH_LOCAL_AREA_NOT_FOUND" }), "error");
        townInput.focus();
        return;
      }

      town = selectedOrTypedTown;
      townInput.value = town;
      clearTownSuggestions();
    }

    const coords = await getCoordinates(town, countryCode);
    if (countryCode === "GH" && coords.admin2) {
      townInput.value = coords.admin2;
    } else {
      townInput.value = coords.name;
    }

    overviewTitle.textContent =
      `${crop.toUpperCase()} – ${coords.name}, ${coords.country || countryName}`;

    setStatus("Fetching rainfall data...", "info");

    const rainArray = await getRainForecast(
      coords.latitude,
      coords.longitude
    );

    const stats = analyzeRainfall(rainArray);

    rainTotalEl.textContent = `${stats.totalRain} mm`;
    rainyDaysEl.textContent = stats.rainyDays;
    maxDrySpellEl.textContent = stats.maxDrySpell;

    drawRainChart(rainArray);


    // TEMP: store coordinates for next step
    window.selectedLocation = coords;
    window.selectedCrop = crop;
    window.rainStats = stats;
    window.dailyRain = rainArray;

    setStatus("");
    showScreen(screenOverview);

  } catch (error) {
    setStatus(getStatusMessageForError(error), "error");
  } finally {
    setCheckingState(false);
  }
});

checkTownBtn.addEventListener("click", async() => {
  const countryCode = countrySelect.value;
  const countryName = countrySelect.options[countrySelect.selectedIndex]?.text || "";
  let town = townInput.value.trim();
  const selectedTownSuggestion = getSelectedTownSuggestion(town);

  if (!countryCode) {
    setStatus(getStatusMessageForError({ code: "COUNTRY_REQUIRED" }), "error");
    return;
  }

  if (!town) {
    setStatus(getStatusMessageForError({ code: "TOWN_REQUIRED" }), "error");
    return;
  }

  if (!selectedTownSuggestion && !isValidTown(town)) {
    setStatus(getStatusMessageForError({ code: "TOWN_INVALID" }), "error");
    return;
  }

  setTownCheckingState(true);
  setStatus("Checking town...", "info");

  try {
    if (countryCode === "GH") {
      await ensureGhanaLocalAreasLoaded();
      const selectedOrTypedTown = selectedTownSuggestion || town;
      const normalizedTown = normalizeLookupText(selectedOrTypedTown);

      if (!ghanaLocalAreaSet.has(normalizedTown)) {
        const closest = getClosestGhanaAreaMatches(selectedOrTypedTown);
        if (closest.length > 0) {
          showTownSuggestions(closest);
        } else {
          clearTownSuggestions();
        }
        setStatus(getStatusMessageForError({ code: "GH_LOCAL_AREA_NOT_FOUND" }), "error");
        townInput.focus();
        return;
      }

      town = selectedOrTypedTown;
      townInput.value = town;
      clearTownSuggestions();
    }

    const coords = await getCoordinates(town, countryCode);
    if (countryCode === "GH" && coords.admin2) {
      townInput.value = coords.admin2;
    } else {
      townInput.value = coords.name;
    }

    setStatus(`Town found: ${townInput.value}, ${coords.country || countryName}.`, "success");
  } catch (error) {
    setStatus(getStatusMessageForError(error), "error");
  } finally {
    setTownCheckingState(false);
  }
});

gpsBtn.addEventListener("click", () => {
  if (gpsModeEnabled) {
    setGpsMode(false);
    setStatus("GPS mode turned off. Manual inputs are active.", "info");
    return;
  }

  if (!("geolocation" in navigator)) {
    setStatus("GPS is not supported on this device/browser.", "error");
    return;
  }

  gpsBtn.disabled = true;
  gpsBtn.textContent = "Detecting GPS...";
  setStatus("Requesting GPS location...", "info");

  navigator.geolocation.getCurrentPosition(
    (position) => {
      gpsBtn.disabled = false;
      const coords = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude
      };
      clearTownSuggestions();
      setGpsMode(true, coords);
      setStatus("GPS location captured. Manual inputs are now inactive.", "success");
    },
    (error) => {
      gpsBtn.disabled = false;
      gpsBtn.textContent = "Use GPS location";

      if (error.code === error.PERMISSION_DENIED) {
        setStatus("GPS permission denied. Allow location access and try again.", "error");
      } else if (error.code === error.POSITION_UNAVAILABLE) {
        setStatus("GPS position unavailable. Move to an open area and try again.", "error");
      } else if (error.code === error.TIMEOUT) {
        setStatus("GPS request timed out. Please try again.", "error");
      } else {
        setStatus("Could not get GPS location right now.", "error");
      }
    },
    {
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 0
    }
  );
});


async function getRainForecast(lat, lon) {
  try {
    const url =
      `${FORECAST_API_URL}?latitude=${lat}&longitude=${lon}` +
      `&daily=precipitation_sum&forecast_days=10&timezone=auto`;

    const response = await fetchWithTimeout(url);

    if (!response.ok) {
      const forecastHttpError = new Error("Forecast request failed");
      forecastHttpError.code = "FORECAST_HTTP";
      throw forecastHttpError;
    }

    const data = await response.json();
    const rainArray = data?.daily?.precipitation_sum;

    if (!Array.isArray(rainArray) || rainArray.length === 0) {
      const invalidForecastError = new Error("Missing forecast data");
      invalidForecastError.code = "FORECAST_INVALID";
      throw invalidForecastError;
    }

    return rainArray; // array of rainfall (mm)
  } catch (error) {
    throw toAppError(error, "FORECAST_UNKNOWN", "Unable to fetch rainfall forecast");
  }
}


// Overview → Input
backBtn.addEventListener("click", () => {
  showScreen(screenInput);
});

// Overview → Recommendation
toRecommendationBtn.addEventListener("click", () => {
  const stats = window.rainStats;
  const crop = window.selectedCrop;

  const decision = getPlantingDecision(stats, crop);

  // Reset card state
  decisionCard.className = "decision-card";

  // Apply decision styling
  if (decision.status === "good") {
    decisionCard.classList.add("decision-good");
  } else if (decision.status === "wait") {
    decisionCard.classList.add("decision-wait");
  } else {
    decisionCard.classList.add("decision-bad");
  }

  // Populate UI
  decisionTitle.textContent = decision.title;
  decisionReason.textContent = decision.reason;

  expTotalRain.textContent = `${stats.totalRain} mm`;
  expRainyDays.textContent = stats.rainyDays;
  expDrySpell.textContent = `${stats.maxDrySpell} days`;

  currentDecision = decision;
  akanText.textContent = "";
  setVoiceStatus("");
  setSpeakingState(false);
  akanCard.classList.add("hidden");

  showScreen(screenRecommendation);
});


// Recommendation → Overview
backToOverviewBtn.addEventListener("click", () => {
  stopSpeech();
  showScreen(screenOverview);
});

// Restart → Input
restartBtn.addEventListener("click", () => {
  stopSpeech();
  showScreen(screenInput);
});

translateSpeakBtn.addEventListener("click", async() => {
  if (!currentDecision || !window.rainStats) {
    setVoiceStatus("No recommendation to translate yet.", "error");
    return;
  }

  const translatedText = buildAkanRecommendation(currentDecision, window.rainStats);
  akanText.textContent = translatedText;
  akanCard.classList.remove("hidden");

  setVoiceStatus("Preparing voice playback...", "info");
  try {
    await playRecordedAkanAudio(currentDecision.status);
  } catch (_error) {
    speakAkanBrowserFallback(translatedText);
  }
});

stopSpeakBtn.addEventListener("click", () => {
  stopSpeech();
  setVoiceStatus("Voice playback stopped.", "info");
});


// ===== Input fields =====
const countrySelect = document.getElementById("countrySelect");
const townInput = document.getElementById("townInput");
const cropSelect = document.getElementById("cropSelect");
const statusText = document.getElementById("statusText");

// ===== Overview placeholders =====
const overviewTitle = document.getElementById("overviewTitle");

countrySelect.addEventListener("change", () => {
  clearTownSuggestions();
});

townInput.addEventListener("input", () => {
  if (townInputDebounceId) {
    clearTimeout(townInputDebounceId);
  }

  townInputDebounceId = setTimeout(() => {
    updateTownSuggestionsFromTyping();
  }, 250);
});
