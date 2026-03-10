const  GEO_API_URL = "https://geocoding-api.open-meteo.com/v1/search";

const FORECAST_API_URL = "https://api.open-meteo.com/v1/forecast";
const REQUEST_TIMEOUT_MS = 12000;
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
const confirmCandidateBtn = document.getElementById("confirmCandidateBtn");

let currentDecision = null;
let currentAudio = null;
let pendingCandidates = [];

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
    case "CANDIDATE_REQUIRED":
      return "Please select one town/city from the list.";
    case "REQUEST_TIMEOUT":
      return "The request timed out. Check your internet and try again.";
    case "FORECAST_INVALID":
      return "Rainfall data is unavailable for this location right now.";
    default:
      return "Could not fetch data right now. Please try again.";
  }
}

function normalizeGeoResult(location) {
  return {
    latitude: location.latitude,
    longitude: location.longitude,
    name: location.name,
    country: location.country,
    admin1: location.admin1 || "",
    admin2: location.admin2 || ""
  };
}

function buildCandidateLabel(location) {
  const parts = [location.name];
  if (location.admin2) {
    parts.push(location.admin2);
  }
  if (location.admin1) {
    parts.push(location.admin1);
  }
  if (location.country) {
    parts.push(location.country);
  }

  return parts.join(", ");
}

function hideCandidatePicker() {
  candidatePicker.classList.add("hidden");
  candidateSelect.innerHTML = "";
  pendingCandidates = [];
}

function showCandidatePicker(candidates) {
  candidateSelect.innerHTML = "";
  pendingCandidates = candidates;

  candidates.forEach((candidate, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = buildCandidateLabel(candidate);
    candidateSelect.appendChild(option);
  });

  candidatePicker.classList.remove("hidden");
}

async function getCoordinates(city, countryCode) {
  try {
    const geocodingUrl =
      `${GEO_API_URL}?name=${encodeURIComponent(city)}&count=1` +
      `&countryCode=${encodeURIComponent(countryCode)}`;

    const response = await fetchWithTimeout(
      geocodingUrl
    );

    if (!response.ok) {
      const geoHttpError = new Error("Geocoding request failed");
      geoHttpError.code = "GEO_HTTP";
      throw geoHttpError;
    }

    const data = await response.json();

    if (!data.results || data.results.length === 0) {
      const geoNotFoundError = new Error("Location not found");
      geoNotFoundError.code = "GEO_NOT_FOUND";
      throw geoNotFoundError;
    }

    return normalizeGeoResult(data.results[0]);

  } catch (error) {
    throw toAppError(error, "GEO_UNKNOWN", "Unable to resolve location");
  }
}

async function getCoordinateCandidates(city, countryCode) {
  try {
    const geocodingUrl =
      `${GEO_API_URL}?name=${encodeURIComponent(city)}&count=8` +
      `&countryCode=${encodeURIComponent(countryCode)}`;

    const response = await fetchWithTimeout(geocodingUrl);

    if (!response.ok) {
      const candidateHttpError = new Error("Candidate geocoding request failed");
      candidateHttpError.code = "GEO_HTTP";
      throw candidateHttpError;
    }

    const data = await response.json();
    if (!data.results || data.results.length === 0) {
      return [];
    }

    return data.results.map(normalizeGeoResult);
  } catch (error) {
    throw toAppError(error, "GEO_UNKNOWN", "Unable to resolve location candidates");
  }
}

async function fetchAndDisplayForecast(coords, crop, countryName) {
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

  window.selectedLocation = coords;
  window.selectedCrop = crop;
  window.rainStats = stats;
  window.dailyRain = rainArray;

  setStatus("");
  showScreen(screenOverview);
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
  const town = townInput.value.trim();
  const crop = cropSelect.value;

  if (!countryCode) {
    setStatus(getStatusMessageForError({ code: "COUNTRY_REQUIRED" }), "error");
    return;
  }

  if (!town) {
    setStatus(getStatusMessageForError({ code: "TOWN_REQUIRED" }), "error");
    return;
  }

  if (!isValidTown(town)) {
    setStatus(getStatusMessageForError({ code: "TOWN_INVALID" }), "error");
    return;
  }

  hideCandidatePicker();
  setCheckingState(true);
  setStatus("Finding location...", "info");

  try {
    const coords = await getCoordinates(town, countryCode);
    await fetchAndDisplayForecast(coords, crop, countryName);

  } catch (error) {
    if (error.code === "GEO_NOT_FOUND") {
      try {
        const candidates = await getCoordinateCandidates(town, countryCode);
        if (candidates.length) {
          showCandidatePicker(candidates);
          setStatus("No exact match found. Select your town/city from the list.", "info");
        } else {
          setStatus(getStatusMessageForError(error), "error");
        }
      } catch {
        setStatus("Could not fetch town suggestions. Please try a more specific name.", "error");
      }
    } else {
      setStatus(getStatusMessageForError(error), "error");
    }
  } finally {
    setCheckingState(false);
  }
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

confirmCandidateBtn.addEventListener("click", async() => {
  const selectedIndex = Number(candidateSelect.value);
  if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= pendingCandidates.length) {
    setStatus(getStatusMessageForError({ code: "CANDIDATE_REQUIRED" }), "error");
    return;
  }

  const selectedCandidate = pendingCandidates[selectedIndex];
  const countryName = countrySelect.options[countrySelect.selectedIndex]?.text || "";
  const crop = cropSelect.value;

  setCheckingState(true);
  setStatus("Using selected town/city...", "info");
  try {
    await fetchAndDisplayForecast(selectedCandidate, crop, countryName);
    hideCandidatePicker();
  } catch (error) {
    setStatus(getStatusMessageForError(error), "error");
  } finally {
    setCheckingState(false);
  }
});


// ===== Input fields =====
const countrySelect = document.getElementById("countrySelect");
const townInput = document.getElementById("townInput");
const cropSelect = document.getElementById("cropSelect");
const statusText = document.getElementById("statusText");
const candidatePicker = document.getElementById("candidatePicker");
const candidateSelect = document.getElementById("candidateSelect");

// ===== Overview placeholders =====
const overviewTitle = document.getElementById("overviewTitle");
