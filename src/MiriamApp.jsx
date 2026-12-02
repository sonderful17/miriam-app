import React, { useState, useEffect } from 'react';

// Import Lexend font
const fontLink = document.createElement('link');
fontLink.href = 'https://fonts.googleapis.com/css2?family=Lexend:wght@300;400;500;600;700;800&display=swap';
fontLink.rel = 'stylesheet';
document.head.appendChild(fontLink);

const moonEmojis = {
  new: '🌑',
  waxingCrescent: '🌒',
  full: '🌕',
  waningGibbous: '🌖',
  lastQuarter: '🌗',
};

// --- Date helpers ---------------------------------------------------------
// Dates are stored as 'YYYY-MM-DD' strings in the user's *local* calendar.
// `new Date('YYYY-MM-DD')` and `toISOString()` both use UTC, which shifts the
// date by a day for anyone west of UTC, so always go through these helpers.
const MS_PER_DAY = 1000 * 60 * 60 * 24;

const toLocalDateStr = (date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const parseLocalDate = (str) => {
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d);
};

// Whole calendar days from `fromStr` to `toStr` (rounded, so DST shifts don't matter)
const daysBetween = (fromStr, toStr) =>
  Math.round((parseLocalDate(toStr) - parseLocalDate(fromStr)) / MS_PER_DAY);

const addDays = (dateStr, n) => {
  const date = parseLocalDate(dateStr);
  date.setDate(date.getDate() + n);
  return toLocalDateStr(date);
};

const formatLocalDate = (str) => (str ? parseLocalDate(str).toLocaleDateString() : '—');

// --- Phase model ------------------------------------------------------------
// The luteal phase is fairly constant (~12–14 days); cycle-length variation
// comes from the follicular phase. So ovulation is anchored to the END of the
// cycle (≈ cycleLength − 14), not fixed at day 14. For a 28-day cycle this
// gives the classic ranges: Menstrual 1–5, Follicular 6–13, Ovulatory 14–16,
// Early Luteal 17–23, Late Luteal 24–28.
const DEFAULT_CYCLE_LENGTH = 28;
const DEFAULT_PERIOD_LENGTH = 5;

const sanitiseLengths = (cycleLength, periodLength) => {
  const cycle = Number.isFinite(cycleLength) && cycleLength >= 15 && cycleLength <= 60
    ? Math.round(cycleLength) : DEFAULT_CYCLE_LENGTH;
  const period = Number.isFinite(periodLength) && periodLength >= 1 && periodLength <= 14
    ? Math.round(periodLength) : DEFAULT_PERIOD_LENGTH;
  return { cycle, period: Math.min(period, cycle - 1) };
};

// Inclusive day ranges for each phase. A range with start > end is empty
// (e.g. a very short cycle with a long period can have no follicular days).
const getPhaseRanges = (cycleLength, periodLength) => {
  const { cycle, period } = sanitiseLengths(cycleLength, periodLength);
  const ovulatoryStart = Math.max(period + 1, cycle - 14);
  const ovulatoryEnd = Math.max(ovulatoryStart, cycle - 12);
  const lateLutealStart = Math.max(ovulatoryEnd + 1, cycle - 4);
  return {
    'Menstrual': { start: 1, end: period },
    'Follicular': { start: period + 1, end: ovulatoryStart - 1 },
    'Ovulatory': { start: ovulatoryStart, end: ovulatoryEnd },
    'Early Luteal': { start: ovulatoryEnd + 1, end: lateLutealStart - 1 },
    'Late Luteal': { start: lateLutealStart, end: cycle },
  };
};

const PHASE_ORDER = ['Menstrual', 'Follicular', 'Ovulatory', 'Early Luteal', 'Late Luteal'];

const getPhaseForCycleDay = (cycleDay, cycleLength, periodLength) => {
  const ranges = getPhaseRanges(cycleLength, periodLength);
  const phase = PHASE_ORDER.find((p) => cycleDay >= ranges[p].start && cycleDay <= ranges[p].end)
    ?? 'Late Luteal';
  return { phase, phaseDay: cycleDay - ranges[phase].start + 1 };
};

const formatPhaseRange = ({ start, end }) =>
  start > end ? 'none this cycle' : start === end ? `Day ${start}` : `Days ${start}–${end}`;

// Where today sits relative to the last logged period. Three states:
//  - 'on-track':  within the predicted cycle
//  - 'late':      past the predicted cycle by up to MAX_DAYS_LATE days. The
//                 cycle is treated as running long (still Late Luteal), rather
//                 than silently wrapping into a new predicted cycle.
//  - 'estimated': later than that, so a period probably wasn't logged. Roll
//                 forward to a predicted cycle and label it as an estimate.
const MAX_DAYS_LATE = 14;

const getCycleStatus = (profile, todayStr = toLocalDateStr()) => {
  const { cycle, period } = sanitiseLengths(profile.averageCycleLength, profile.averagePeriodLength);
  const daysSince = daysBetween(profile.lastPeriodStart, todayStr);
  const daysLate = daysSince - cycle; // 0 = due today, >0 = late
  const expectedDate = addDays(profile.lastPeriodStart, cycle);

  if (daysLate >= 0 && daysLate <= MAX_DAYS_LATE) {
    const cycleDay = daysSince + 1;
    const { phaseDay } = getPhaseForCycleDay(cycleDay, cycle, period);
    return {
      status: 'late', cycle, period, cycleDay, phase: 'Late Luteal', phaseDay,
      daysLate, expectedDate, cycleStart: profile.lastPeriodStart, daysShown: cycleDay,
    };
  }

  // Positive modulo, so a start date in the future can't produce a negative day
  const cycleDay = (((daysSince % cycle) + cycle) % cycle) + 1;
  const { phase, phaseDay } = getPhaseForCycleDay(cycleDay, cycle, period);
  return {
    status: daysLate > MAX_DAYS_LATE ? 'estimated' : 'on-track',
    cycle, period, cycleDay, phase, phaseDay, daysLate, expectedDate,
    cycleStart: addDays(todayStr, -(cycleDay - 1)), daysShown: cycle,
  };
};

const pluralDays = (n) => `${n} day${n === 1 ? '' : 's'}`;

// Period length in days from inclusive start/end dates, or null if unusable
const periodLengthFromDates = (startStr, endStr) => {
  if (!startStr || !endStr) return null;
  const length = daysBetween(startStr, endStr) + 1;
  return length >= 1 && length <= 14 ? length : null;
};

// --- Period history -----------------------------------------------------------
// periodHistory is a chronological list of { start, end, cycleLength }, where
// cycleLength is filled in once the NEXT period is logged. Averages are
// recalculated from the most recent cycles. Until there are 3 real cycles, the
// user's own estimate (profile.statedCycleLength) counts as one extra data
// point, so a single unusual cycle can't swing predictions too far.
const HISTORY_WINDOW = 6;
const MIN_CYCLES_WITHOUT_ESTIMATE = 3;

const mean = (nums) => Math.round(nums.reduce((sum, n) => sum + n, 0) / nums.length);

const sortHistory = (history) => [...(history || [])].sort((a, b) => a.start.localeCompare(b.start));

const recalculateProfile = (profile, history) => {
  const latest = history[history.length - 1];
  const cycleLengths = history
    .map((h) => h.cycleLength)
    .filter((n) => Number.isFinite(n) && n >= 15 && n <= 60)
    .slice(-HISTORY_WINDOW);
  const periodLengths = history
    .map((h) => periodLengthFromDates(h.start, h.end))
    .filter(Boolean)
    .slice(-HISTORY_WINDOW);
  const estimate = profile.statedCycleLength ?? profile.averageCycleLength;
  const cycleSamples = cycleLengths.length < MIN_CYCLES_WITHOUT_ESTIMATE
    ? [...cycleLengths, estimate].filter(Number.isFinite)
    : cycleLengths;

  return {
    ...profile,
    statedCycleLength: estimate,
    lastPeriodStart: latest.start,
    lastPeriodEnd: latest.end || '',
    averageCycleLength: cycleSamples.length ? mean(cycleSamples) : profile.averageCycleLength,
    averagePeriodLength: periodLengths.length ? mean(periodLengths) : profile.averagePeriodLength,
  };
};

// Older saved data may be missing periodHistory; rebuild it from the profile
const getHistory = (userData) => {
  const history = sortHistory(userData.periodHistory);
  if (history.length) return history;
  return [{ start: userData.profile.lastPeriodStart, end: userData.profile.lastPeriodEnd || null, cycleLength: null }];
};

const addPeriodStart = (userData, dateStr) => {
  const history = getHistory(userData);
  const last = history[history.length - 1];
  history[history.length - 1] = { ...last, cycleLength: daysBetween(last.start, dateStr) };
  history.push({ start: dateStr, end: null, cycleLength: null });
  return { ...userData, periodHistory: history, profile: recalculateProfile(userData.profile, history) };
};

const addPeriodEnd = (userData, dateStr) => {
  const history = getHistory(userData);
  history[history.length - 1] = { ...history[history.length - 1], end: dateStr };
  return { ...userData, periodHistory: history, profile: recalculateProfile(userData.profile, history) };
};

// Undo the most recently logged period (e.g. logged by mistake)
const removeLatestPeriod = (userData) => {
  const history = getHistory(userData);
  if (history.length < 2) return userData;
  history.pop();
  history[history.length - 1] = { ...history[history.length - 1], cycleLength: null };
  return { ...userData, periodHistory: history, profile: recalculateProfile(userData.profile, history) };
};

// --- Hormonal contraception -------------------------------------------------
// Miriam's phases assume a natural, ovulatory cycle. Most hormonal methods
// suppress ovulation and flatten the estrogen/progesterone curve, so the
// phase guidance may not apply. We ask at onboarding (editable in Me) and
// explain why rather than blocking use.
// Stored as profile.contraception: 'yes' | 'no'. Earlier builds stored the
// method itself ('combined', 'mini-pill', ...) or 'none'; normalise on read.
const CONTRACEPTION_OPTIONS = [
  { value: 'no', label: 'No', hint: 'Copper IUDs are non-hormonal' },
  { value: 'yes', label: 'Yes', hint: 'Combined pill, patch or ring, progestin-only (mini) pill, implant or injection, hormonal IUD' },
];

const normaliseContraception = (value) => {
  if (!value) return '';
  if (value === 'no' || value === 'none') return 'no';
  return 'yes';
};

const contraceptionLabel = (value) =>
  ({ yes: 'Yes', no: 'No' })[normaliseContraception(value)] ?? 'Not set';

const usesHormonalContraception = (value) => normaliseContraception(value) === 'yes';

const ContraceptionPicker = ({ value, onChange }) => (
  <div className="space-y-2" role="radiogroup" aria-label="Hormonal contraception">
    {CONTRACEPTION_OPTIONS.map((option) => {
      const selected = normaliseContraception(value) === option.value;
      return (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={selected}
          onClick={() => onChange(option.value)}
          className={`w-full text-left px-4 py-3 rounded-xl border-2 transition ${
            selected
              ? 'border-plum-900 bg-plum-900 text-white'
              : 'border-plum-200 bg-white text-plum-900 hover:bg-plum-50'
          }`}
        >
          <span className="font-medium">{option.label}</span>
          <span className={`block text-sm ${selected ? 'text-white/80' : 'text-plum-500'}`}>{option.hint}</span>
        </button>
      );
    })}
  </div>
);

const ContraceptionNotice = ({ value }) => {
  if (!usesHormonalContraception(value)) return null;
  return (
    <div role="alert" className="miriam-pop bg-peach-50 border-2 border-peach-400 rounded-xl p-4 space-y-3">
      <p className="font-semibold text-plum-900">Miriam may not be the right fit for you right now</p>
      <p className="text-sm text-plum-700 leading-relaxed">
        Miriam's phases are based on the natural rise and fall of estrogen and progesterone in a cycle where you ovulate. Hormonal contraception changes that:
      </p>
      <ul className="text-sm text-plum-700 leading-relaxed space-y-2">
        <li>
          <strong className="text-plum-900">Combined pill, patch or ring:</strong> synthetic estrogen and progestin keep hormone levels fairly steady and stop ovulation. The bleed in your break week is a withdrawal bleed, not a true period.
        </li>
        <li>
          <strong className="text-plum-900">Implant or injection:</strong> a steady dose of progestin usually stops ovulation, and bleeding is often irregular, light or absent.
        </li>
        <li>
          <strong className="text-plum-900">Hormonal IUD or mini pill:</strong> many people still ovulate, depending on the method, so a natural cycle may continue underneath. Bleeding often gets lighter or less predictable, which makes it hard to tell which phase you're in.
        </li>
      </ul>
      <p className="text-sm text-plum-700 leading-relaxed">
        You're still welcome to use Miriam for general information. If you're experiencing discomfort or symptoms, talk to a doctor, nurse or pharmacist.
      </p>
    </div>
  );
};

// --- Period tracker card (Today tab) ----------------------------------------
const formatShortDate = (str) =>
  parseLocalDate(str).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

const PeriodTracker = ({ userData, onUpdate }) => {
  const today = toLocalDateStr();
  const [mode, setMode] = useState(null); // null | 'start' | 'end'
  const [date, setDate] = useState(today);

  const history = getHistory(userData);
  const latest = history[history.length - 1];
  const { status, daysLate, expectedDate: expected } = getCycleStatus(userData.profile, today);
  const daysSinceStart = daysBetween(latest.start, today);
  const canLogEnd = !latest.end && daysSinceStart >= 0 && daysSinceStart <= 13;
  const canLogStart = latest.start < today;

  const minDate = mode === 'start' ? addDays(latest.start, 1) : latest.start;
  const dateIsValid = Boolean(date) && date >= minDate && date <= today;

  const open = (nextMode) => { setMode(nextMode); setDate(today); };
  const save = () => {
    if (!dateIsValid) return;
    onUpdate(mode === 'start' ? addPeriodStart(userData, date) : addPeriodEnd(userData, date));
    setMode(null);
  };

  return (
    <div className="bg-white rounded-2xl p-5 shadow-md border border-plum-100 space-y-3">
      <h3 className="font-bold text-lg text-plum-900">Your period</h3>
      <p className="text-sm text-plum-700">
        {canLogEnd
          ? `Period started ${formatShortDate(latest.start)}. Let Miriam know when it ends.`
          : status === 'late'
            ? `Your period was expected around ${formatShortDate(expected)}. Cycles often vary by a few days. If it has started, log it here so Miriam stays on track.`
            : status === 'estimated'
              ? `No period logged since ${formatShortDate(latest.start)}. Log your latest period to bring Miriam back on track.`
              : `Next period expected around ${formatShortDate(expected)}.`}
      </p>
      {!canLogEnd && status === 'late' && daysLate >= 7 && (
        <p className="text-sm text-plum-700 bg-peach-50 border border-peach-200 rounded-xl p-3">
          If your period is a week or more late and you could be pregnant, a pregnancy test can tell you.
        </p>
      )}
      {!canLogEnd && daysSinceStart >= 90 && (
        <p className="text-sm text-plum-700 bg-peach-50 border border-peach-200 rounded-xl p-3">
          If you really haven't had a period for 3 months or more and you aren't pregnant, talk to a doctor. Missed periods can have many treatable causes.
        </p>
      )}

      {mode ? (
        <div className="bg-plum-50 rounded-xl p-4 border border-plum-200 space-y-3">
          <label className="block text-sm font-medium text-plum-900" htmlFor="period-date">
            {mode === 'start' ? 'First day of bleeding' : 'Last day of bleeding'}
          </label>
          <input
            id="period-date"
            type="date"
            value={date}
            min={minDate}
            max={today}
            onChange={(e) => setDate(e.target.value)}
            className="w-full px-4 py-2 border-2 border-plum-200 rounded-xl focus:border-peach-400 focus:ring-2 focus:ring-peach-100 focus:outline-none"
          />
          <div className="flex space-x-3">
            <button onClick={() => setMode(null)} className="flex-1 bg-white text-plum-700 py-2 rounded-xl font-semibold hover:bg-plum-100 transition border border-plum-200">
              Cancel
            </button>
            <button onClick={save} disabled={!dateIsValid} className="flex-1 bg-plum-900 text-white py-2 rounded-xl font-semibold hover:bg-plum-800 transition disabled:opacity-50 disabled:cursor-not-allowed">
              Save
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row gap-3">
          {canLogStart && (
            <button onClick={() => open('start')} className="flex-1 bg-peach-400 text-white py-3 rounded-xl font-semibold hover:bg-peach-500 transition">
              My period started
            </button>
          )}
          {canLogEnd && (
            <button onClick={() => open('end')} className="flex-1 bg-plum-50 text-plum-900 py-3 rounded-xl font-semibold hover:bg-plum-100 transition border border-plum-200">
              My period ended
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// --- Medical guidance and sources ---------------------------------------------
// General red flags, based on ACOG / AAFP patient guidance. Phase-specific ones
// live in phaseGuides[...].seeADoctor.
const GENERAL_DOCTOR_SIGNS = [
  'Periods so heavy you soak through a pad or tampon every hour for several hours, or that last more than 7 days',
  'Period pain that stops you doing everyday things, or isn\'t helped by pain relievers',
  'Cycles that are regularly shorter than 21 days or longer than 35 days (for adults)',
  'No period for 3 months or more when you aren\'t pregnant',
  'Bleeding between periods or after sex',
  'PMS that seriously affects your work, relationships or daily life every month',
];

const CRISIS_NOTE = 'If you ever have thoughts of harming yourself, contact a doctor straight away, or call your local emergency number or a crisis line.';

const SOURCES = [
  { label: 'Colenso-Semple et al. (2023). Menstrual cycle phase and strength training: an umbrella review. Frontiers in Sports and Active Living', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10076834' },
  { label: 'Jang et al. (2025). Menstrual cycle effects on cognitive performance: a meta-analysis. PLOS ONE', url: 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11913300/' },
  { label: 'Benton et al. (2020). Effect of the menstrual cycle on resting metabolism: a meta-analysis. PLOS ONE', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7357764' },
  { label: 'Effect of the menstrual cycle on energy intake: a meta-analysis (2025). Nutrition Reviews', url: 'https://pubmed.ncbi.nlm.nih.gov/39008822/' },
  { label: 'Bull et al. (2019). Real-world menstrual cycle characteristics of more than 600,000 cycles. npj Digital Medicine', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6710244' },
  { label: 'ACOG. Premenstrual Syndrome (PMS) patient FAQ', url: 'https://www.acog.org/womens-health/faqs/premenstrual-syndrome' },
  { label: 'ACOG. Heavy Menstrual Bleeding patient FAQ', url: 'https://www.acog.org/womens-health/faqs/heavy-menstrual-bleeding' },
  { label: 'AAFP (2021). Dysmenorrhea: rapid evidence review. American Family Physician', url: 'https://www.aafp.org/pubs/afp/issues/2021/0800/p164.html' },
  { label: 'NIH Office of Dietary Supplements. Iron fact sheet', url: 'https://ods.od.nih.gov/factsheets/Iron-Consumer/' },
];

const SeeADoctorCard = ({ title = 'When to talk to a doctor', items, footer }) => (
  <div className="bg-white rounded-3xl p-6 shadow-md border-2 border-peach-300">
    <h3 className="text-lg font-bold text-plum-900 mb-3">{title}</h3>
    <ul className="space-y-2 text-sm text-plum-700 leading-relaxed list-disc pl-5">
      {items.map((item) => <li key={item}>{item}</li>)}
    </ul>
    {footer && <p className="text-sm text-plum-700 leading-relaxed mt-3">{footer}</p>}
  </div>
);

const TraditionalPerspective = ({ text }) => (
  <div className="bg-white rounded-xl p-3 border border-dashed border-plum-300 space-y-1">
    <p className="text-xs font-semibold uppercase tracking-wide text-plum-500">Traditional perspectives</p>
    <p className="text-xs text-plum-500 italic">From Traditional Chinese Medicine (TCM) and Ayurveda. These are traditional practices, not scientific evidence.</p>
    <p className="text-sm text-plum-700 leading-relaxed whitespace-pre-line">{text}</p>
  </div>
);

const CHECK_IN_OPTIONS = [
  { key: 'lowSleep', label: 'Slept badly' },
  { key: 'stressed', label: 'Stressed' },
  { key: 'lowEnergy', label: 'Low energy' },
  { key: 'lowMood', label: 'Low mood' },
];

const CycleApp = () => {
  const [userData, setUserData] = useState(null);
  const [currentStep, setCurrentStep] = useState(0);
  const [currentView, setCurrentView] = useState('today'); // 'today', 'cycle', 'learn', 'me', 'about'
  const [learnPhase, setLearnPhase] = useState(null);
  const [onboardingData, setOnboardingData] = useState({
    lastPeriodStart: '',
    lastPeriodEnd: '',
    averageCycleLength: 28,
    averagePeriodLength: 5,
    contraception: ''
  });

  // Load data from localStorage on mount
  useEffect(() => {
    const stored = localStorage.getItem('cycleAppData');
    if (stored) {
      setUserData(JSON.parse(stored));
    }
  }, []);

  // Save data to localStorage whenever it changes
  const saveUserData = (data) => {
    localStorage.setItem('cycleAppData', JSON.stringify(data));
    setUserData(data);
  };

  // Complete onboarding
  const completeOnboarding = () => {
    const periodLength = periodLengthFromDates(onboardingData.lastPeriodStart, onboardingData.lastPeriodEnd);
    const { cycle } = sanitiseLengths(onboardingData.averageCycleLength, DEFAULT_PERIOD_LENGTH);
    const newUserData = {
      profile: {
        ...onboardingData,
        averageCycleLength: cycle,
        statedCycleLength: cycle,
        averagePeriodLength: periodLength ?? DEFAULT_PERIOD_LENGTH,
        createdAt: new Date().toISOString()
      },
      periodHistory: [{
        start: onboardingData.lastPeriodStart,
        end: onboardingData.lastPeriodEnd,
        cycleLength: null
      }]
    };
    saveUserData(newUserData);
  };

  // Calculate current cycle phase
  const calculatePhase = () => {
    if (!userData?.profile?.lastPeriodStart) return null;
    
    const status = getCycleStatus(userData.profile);
    return { ...status, phaseColor: phaseGuides[status.phase].color, cycleLength: status.cycle };
  };

  // Get guidance based on phase and today's (unsaved) check-in:
  // checkIn = { lowSleep, stressed, lowEnergy, lowMood } booleans
  const getGuidance = (phase, checkIn = {}) => {
    // Today-tab guidance. "science" is what the evidence supports; where the
    // research is thin or mixed, say so rather than overstating it.
    const baseGuidance = {
      'Menstrual': {
        training: {
          message: 'Gentle movement, or rest if you need it. Many people find light exercise eases cramps.',
          science: 'Estrogen and progesterone are at their lowest. Research hasn\'t found that this phase reliably lowers strength or fitness, but cramps, heavy bleeding and tiredness can make training feel harder. Regular exercise is one of the things doctors recommend for period pain.',
          suggestions: ['Walking', 'Yoga or stretching', 'Easy swim or cycle', 'Rest days', 'Usual training if you feel good']
        },
        nutrition: {
          message: 'Iron-rich foods and warming, easy meals.',
          science: 'You lose iron in menstrual blood, and menstruating adults need about 18 mg a day. Iron from plant foods is absorbed better alongside vitamin C, such as citrus, peppers or berries.',
          suggestions: ['Lentils and beans', 'Red meat or fish', 'Leafy greens', 'Fortified cereal', 'Add a vitamin C food']
        },
        energy: {
          message: 'If your energy is low, it\'s okay to keep plans light and say no without guilt. Rest can be productive too.',
          science: 'Many people feel tired or flat during their period, often because of cramps, poor sleep or blood loss. How you feel is the best guide.',
          suggestions: ['Early night', 'Heat pack', 'Low-key plans', 'Journal']
        },
        fasting: {
          message: 'Eat regularly and focus on nourishment.',
          science: 'Regular meals can help if you feel tired or crampy, not eating can trigger cortisol release if energy is already low.',
          suggestions: ['Eat when hungry', 'Regular meals', 'Stay hydrated']
        }
      },
      'Follicular': {
        training: {
          message: 'Energy often rises after your period. If you feel good, it\'s a nice time to push or try something new.',
          science: 'Estrogen rises through this phase and some people feel stronger and more energetic. Insulin sensitivity, muscle protein synthesis, and pain tolerance improve. You recover faster and build strength more efficiently.',
          suggestions: ['Strength training', 'Intervals', 'Try a new class', 'Progress your lifts if it feels good']
        },
        nutrition: {
          message: 'Balanced meals with whole carbs, protein and plenty of vegetables.',
          science: 'A balanced diet with enough carbohydrate and protein supports whatever training you\'re doing.',
          suggestions: ['Whole grains', 'Sweet potatoes', 'Chicken, fish, tofu or eggs', 'Fermented foods', 'Colourful vegetables']
        },
        energy: {
          message: 'Many people feel more upbeat and sociable as estrogen rises.',
          science: 'Estrogen affects brain chemicals linked to mood, and some people notice they feel brighter in this phase.',
          suggestions: ['Social plans', 'Start something new', 'Get outside']
        },
        fasting: {
          message: 'Eat in the way that suits you, and listen to your hunger.',
          science: 'Many people find their appetite is lower before ovulation, so you may not feel as hungry.',
          suggestions: ['Listen to your body', 'Fuel your training']
        }
      },
      'Ovulatory': {
        training: {
          message: 'Train hard if you feel good but take your warm-up seriously.',
          science: 'Estrogen peaks just before ovulation and testosterone rises slightly. Some studies link higher estrogen around this time to looser ligaments and a higher risk of knee (ACL) injury.',
          suggestions: ['Strength training', 'Group classes', 'Thorough warm-up', 'Landing and agility drills']
        },
        nutrition: {
          message: 'Fibre-rich foods, colourful vegetables and healthy fats.',
          science: 'Progesterone increases appetite and shifts metabolism. You may feel hungrier and healthy-eating advice applies here: fibre, fruit and vegetables, and omega-3 fats from oily fish, walnuts or flax.',
          suggestions: ['Oily fish', 'Berries', 'Dark chocolate', 'Nuts and seeds', 'Whole grains']
        },
        energy: {
          message: 'Some people feel their most social and confident around ovulation.',
          science: 'Libido often rises around ovulation, and some people feel more outgoing. ',
          suggestions: ['Social plans', 'Date night', 'Time outdoors']
        },
        fasting: {
          message: 'Eat in the way that suits you.',
          science: 'Progesterone increases appetite and metabolic rate. Fasting can trigger stress hormones and worsen PMS.',
          suggestions: ['Intuitive eating', 'Listen to hunger cues']
        }
      },
      'Early Luteal': {
        training: {
          message: 'Training can carry on as normal. You may feel warmer, so drink plenty of water in the heat.',
          science: 'After ovulation, progesterone rises and your body temperature goes up by about 0.3–0.5°C. Some people find hard sessions feel tougher, especially in hot conditions, but research hasn\'t found consistent drops in strength or performance.',
          suggestions: ['Strength training', 'Steady cardio', 'Pilates', 'Swimming', 'Extra water in the heat']
        },
        nutrition: {
          message: 'Your appetite may increase, which is normal. Build meals around protein, whole carbs and vegetables.',
          science: 'Studies suggest people eat around 170 calories a day more on average in the luteal phase, and resting metabolism may rise slightly, though results vary. Eat to your hunger and listen to your body.',
          suggestions: ['Whole grains', 'Potatoes', 'Salmon or tofu', 'Leafy greens', 'Nut butters']
        },
        energy: {
          message: 'A good time to keep things steady and finish what you started.',
          science: 'Some people find progesterone calming, while others notice little difference. Energy and mood in this phase vary a lot between people.',
          suggestions: ['Finish projects', 'Organising', 'Small gatherings']
        },
        fasting: {
          message: 'Eat regularly and honour your hunger.',
          science: 'Appetite often increases after ovulation. There\'s little research on fasting by cycle phase, so if you\'re hungry, eat.',
          suggestions: ['Listen to hunger', 'Regular meals']
        }
      },
      'Late Luteal': {
        training: {
          message: 'Keep moving if you can. Regular aerobic exercise is one of the best-supported ways to ease PMS.',
          science: 'Estrogen and progesterone fall before your period, and many people get premenstrual symptoms (PMS). ACOG, the US body for obstetricians and gynaecologists, recommends regular aerobic exercise to ease PMS, including tiredness and low mood. Lighter sessions or rest days are fine too.',
          suggestions: ['Brisk walking', 'Cycling', 'Swimming', 'Yoga', 'Rest if you need it']
        },
        nutrition: {
          message: 'Complex carbs and calcium-rich foods, with less salt, sugar, caffeine and alcohol.',
          science: 'Additional calcium may help some people with PMS symptoms. Restriction generally worsens PMS.',
          suggestions: ['Oats', 'Yogurt or fortified milk', 'Leafy greens', 'Chickpeas', 'Dark chocolate in moderation']
        },
        energy: {
          message: 'Irritability, low mood and tiredness are common before your period. Be gentle with yourself.',
          science: 'Falling hormones are linked to PMS symptoms like mood swings, irritability and tiredness, and most people who menstruate notice some of them. If symptoms seriously affect your life each month, talk to a doctor: it could be PMDD, which is treatable.',
          suggestions: ['Early night', 'Say no to extra plans', 'Time outside', 'Talk to someone you trust']
        },
        fasting: {
          message: 'Eat regular meals to help keep your energy and mood steady.',
          science: 'Long gaps between meals can leave you tired and irritable, which may add to PMS. There\'s little research on fasting by cycle phase, but regular meals with complex carbs are part of standard PMS advice.',
          suggestions: ['Regular meals', 'Protein with complex carbs', 'Eat when hungry']
        }
      }
    };

    const guidance = baseGuidance[phase];
    const isLuteal = phase === 'Early Luteal' || phase === 'Late Luteal';

    // Adjustments in priority order: when several apply to one card, the first
    // one's message is shown and all of their explanations are combined.
    const adjustments = [];
    if (checkIn.lowSleep) {
      adjustments.push({
        training: {
          message: 'Short on sleep? Keep training light today and prioritise rest.',
          modifier: 'Sleep loss lowers exercise performance and makes hard sessions feel harder. Most adults need 7 or more hours a night.'
        },
        fasting: {
          message: 'Eat regular meals today.',
          modifier: 'Short sleep tends to increase hunger and cravings, so regular meals can help keep your energy steady.'
        }
      });
    }
    if (checkIn.stressed) {
      adjustments.push({
        training: {
          message: 'Stressful day? Gentle movement like walking or yoga may suit you better than a hard session.',
          modifier: 'Physical activity can ease stress, but on a high-stress day an easier session is often more sustainable.'
        },
        energy: {
          message: 'Build in some calm: a walk, time outside, or an early night.',
          modifier: 'Rest and relaxation help you recover from stress. Rest isn\'t lazy.'
        },
        fasting: {
          message: 'Eat regular meals today.',
          modifier: 'Skipping meals on a stressful day can leave you low on energy and more irritable.'
        }
      });
    }
    if (checkIn.lowEnergy) {
      adjustments.push({
        training: isLuteal
          ? {
              message: 'Low energy is common in the days before your period. Light movement or rest are both fine.',
              modifier: 'Many people notice lower energy before their period. Go with what your body is telling you.'
            }
          : {
              message: 'Low energy today. Keep movement light and easy.',
              modifier: 'Energy varies from day to day for lots of reasons. Light movement can help, but rest is fine too.'
            }
      });
    }
    if (checkIn.lowMood) {
      adjustments.push({
        energy: {
          message: 'Low mood is okay. A walk or time with someone you trust can help, but so can rest.',
          modifier: 'Regular physical activity is linked to better mood, but forcing yourself rarely helps. If low mood lasts or feels overwhelming, talk to a doctor.'
        }
      });
    }

    const adjusted = { ...guidance };
    for (const card of ['training', 'nutrition', 'energy', 'fasting']) {
      const hits = adjustments.filter((a) => a[card]).map((a) => a[card]);
      if (hits.length) {
        adjusted[card] = {
          ...guidance[card],
          message: hits[0].message,
          modifier: hits.map((h) => h.modifier).join(' ')
        };
      }
    }
    return adjusted;
  };

  // Phase guide content for Learn tab.
  // - summary/details: what current research and clinical guidance support.
  //   Where evidence is limited or mixed, say so.
  // - traditional: Traditional Chinese Medicine / Ayurveda perspectives, shown
  //   under a separate "Traditional perspectives" label, never as science.
  // - seeADoctor: red-flag symptoms shown in a "When to talk to a doctor" card.
  const phaseGuides = {
    Menstrual: {
      title: 'Menstrual Phase',
      subtitle: 'Inner Winter',
      icon: 'new',
      color: 'from-plum-900 to-plum-800',
      cardBg: 'bg-gradient-to-br from-plum-100 to-plum-200',
      overview: 'Day 1 is the first day of bleeding. Estrogen and progesterone are at their lowest, and the lining of the uterus is shed. Bleeding usually lasts between 2 and 7 days.',
      sections: [
        {
          title: 'How You Might Feel',
          summary: '• Lower energy and a need for rest\n• Cramps, lower back pain or headaches\n• A more inward mood\n• Relief once bleeding starts, if PMS was rough',
          details: 'Cramps are caused by prostaglandins, chemicals that make the uterus contract. Headaches can be triggered by the drop in estrogen, especially in people who get migraines.\n\nResearch hasn\'t found reliable changes in memory or attention during your period, but pain and poor sleep can leave you feeling foggy.',
        },
        {
          title: 'Training & Movement',
          summary: 'What works well: whatever feels manageable. Walking, yoga, stretching, swimming, or your usual training if you feel good.\n\nRest days are fine too.',
          details: 'Reviews of the research haven\'t found that strength or fitness reliably drop during your period. What changes for many people is how they feel: cramps, heavy bleeding and tiredness can make training harder.\n\nRegular exercise is one of the things doctors recommend for period pain, and many people find gentle movement helps on the day.',
          traditional: 'TCM views this as the "Blood phase", when the body is releasing. Gentle movement is thought to help Qi circulate without depleting it.\n\nAyurveda sees Vata as dominant, so the emphasis is on grounding rather than depletion.',
          suggestions: ['Walking', 'Restorative yoga', 'Stretching', 'Light swimming', 'Rest days'],
        },
        {
          title: 'Nutrition',
          summary: 'Prioritise: iron-rich foods (red meat, fish, lentils, beans, leafy greens, fortified cereals), a vitamin C food alongside plant iron, and warming, easy meals.',
          details: 'Menstruating adults need about 18 mg of iron a day, more than men or people after menopause, and heavy periods are a common cause of low iron. Iron from plant foods is absorbed better with vitamin C, and less well with tea or coffee at the same meal.\n\nIf you often feel exhausted, dizzy or short of breath, ask a doctor about checking your iron levels.',
          traditional: 'TCM recommends building Blood with bone broth, red dates, goji berries and warming foods, and avoiding cold, raw foods.\n\nAyurveda suggests Vata-calming foods: warm, moist and grounding, such as cooked grains, root vegetables and ghee.',
          suggestions: ['Lentils', 'Leafy greens', 'Red meat or fish', 'Citrus or peppers', 'Warming soups'],
        },
        {
          title: 'Easing Period Pain',
          summary: '• Anti-inflammatory pain relievers (ibuprofen or naproxen), taken when pain or bleeding starts\n• A heat pack or warm bath\n• Regular exercise through the month\n• Rest when you need it',
          details: 'Anti-inflammatory pain relievers (NSAIDs) work by lowering prostaglandins, and doctors recommend them as the first thing to try for period pain. Check the label or ask a pharmacist if you have stomach problems, asthma or other health conditions. Hormonal contraception is another option a doctor may suggest.\n\nPain that stops you doing everyday things, or doesn\'t improve with pain relievers, is worth getting checked. It can be a sign of a condition like endometriosis.',
        },
        {
          title: 'Energy & Social',
          summary: '• Saying no to social plans without guilt\n• Journaling or creative reflection\n• Cozy, low-key activities\n• Time alone or with close friends\n• Early bedtimes\n• Gentle self-compassion',
          details: 'Many people feel more inward or tired during their period. It\'s a reasonable time to keep plans light, but there\'s no need to cancel things if you feel fine.',
        },
        {
          title: 'Meal Timing',
          summary: '• Eat when hungry\n• Regular meals can help if you feel tired or crampy\n• Focus on nourishment, not restriction',
          details: 'There\'s very little research on fasting at different points in the cycle. What is well established is that eating too little overall, especially alongside lots of exercise, can disrupt your periods.',
        },
      ],
      seeADoctor: [
        'Bleeding that soaks through a pad or tampon every hour for several hours in a row',
        'Passing clots larger than about 2.5 cm (1 inch)',
        'A period that lasts more than 7 days',
        'Pain that stops you doing everyday things, or isn\'t helped by pain relievers',
        'Feeling very tired, dizzy or short of breath, which can be signs of low iron',
      ],
      keyTakeaways: [
        'Rest is fine, and gentle movement may ease cramps',
        'Iron-rich foods help replace what you lose',
        'Period pain that disrupts your daily life is worth getting checked',
      ],
    },
    Follicular: {
      title: 'Follicular Phase',
      subtitle: 'Inner Spring',
      icon: 'waxingCrescent',
      color: 'from-peach-300 to-peach-400',
      cardBg: 'bg-gradient-to-br from-peach-50 to-peach-100',
      overview: 'This phase runs from the start of your period until ovulation. FSH prompts follicles in the ovaries to grow, and estrogen rises steadily as one becomes dominant. It\'s the part of the cycle that varies most in length, which is why ovulation day differs between people and from cycle to cycle.',
      sections: [
        {
          title: 'How You Might Feel',
          summary: '• Energy rising after your period\n• A brighter, more motivated mood for some\n• Feeling more sociable\n• Ready to start new things',
          details: 'Estrogen influences brain chemicals linked to mood, such as serotonin, and some people feel noticeably brighter in this phase. Others notice little change.\n\nLarge reviews haven\'t found reliable changes in memory, attention or other thinking skills across the cycle.',
        },
        {
          title: 'Training & Movement',
          summary: 'If you feel good, it\'s a nice time to push: strength training, intervals, or something new.\n\nThere\'s no need to hold back in other phases if you feel good then too.',
          details: 'This phase is often called a "power window", but the evidence is weaker than that suggests. Reviews of the research conclude it\'s premature to say cycle phase meaningfully affects strength, performance, or results from strength training.\n\nSome people do feel stronger now, so use how you feel as your guide.',
          traditional: 'TCM views this as the Yin-building phase, when movement should build strength and vitality.\n\nAyurveda notes that Kapha\'s building qualities dominate, so the body is seen as strong and able to handle more.',
          suggestions: ['Strength training', 'Intervals', 'Plyometrics', 'Try a new class', 'Longer cardio'],
        },
        {
          title: 'Nutrition',
          summary: 'Prioritise: balanced meals with whole carbohydrates (oats, quinoa, sweet potatoes), protein (chicken, fish, eggs, tofu, legumes), vegetables, and fermented foods if you enjoy them.',
          details: 'There isn\'t good evidence that you need to eat differently in this phase. Eating enough carbohydrate and protein supports training at any point in your cycle.\n\nMany people find their appetite is a little lower before ovulation.',
          traditional: 'TCM recommends building Yin and Blood with lighter cooking methods.\n\nAyurveda suggests Kapha-balancing foods: light, fresh and not overly heavy.',
          suggestions: ['Quinoa', 'Sweet potatoes', 'Kimchi & kefir', 'Cruciferous veg', 'Lean protein'],
        },
        {
          title: 'Energy & Social',
          summary: '• Starting new projects\n• Social gatherings\n• Creative brainstorming\n• Learning new skills',
          details: 'If you feel more outgoing, enjoy it. There\'s no need to schedule important work around your cycle, as research hasn\'t found reliable changes in thinking skills between phases.',
        },
        {
          title: 'Meal Timing',
          summary: '• Eat in the way that suits you\n• Listen to your hunger cues',
          details: 'There\'s little research on fasting by cycle phase. Your needs depend more on your activity and health than on your phase.',
        },
        {
          title: 'Common Experiences',
          summary: '• Rising libido\n• Clearer, wetter discharge as ovulation approaches\n• Feeling more energetic',
          details: 'As estrogen rises, cervical fluid usually increases and becomes clearer and more slippery near ovulation. Libido often rises too. Skin and sleep changes vary from person to person.',
        },
      ],
      keyTakeaways: [
        'Many people feel more energetic as estrogen rises',
        'Train hard if it feels good, but there\'s no proven "power window"',
        'This phase varies most in length, so ovulation day differs between people',
      ],
    },
    Ovulatory: {
      title: 'Ovulatory Phase',
      subtitle: 'Inner Summer',
      icon: 'full',
      color: 'from-peach-400 to-peach-600',
      cardBg: 'bg-gradient-to-br from-peach-100 to-peach-200',
      overview: 'A surge of LH triggers the release of an egg, usually about 12–14 days before your next period. Estrogen peaks just before, and testosterone rises slightly. Miriam estimates this window from your average cycle length, so it may be a few days off.',
      sections: [
        {
          title: 'How You Might Feel',
          summary: '• Higher libido\n• More energetic or social, for some\n• Clear, stretchy discharge\n• Mild one-sided pelvic pain for some people',
          details: 'Some people feel a twinge or ache on one side of the lower abdomen around ovulation, called mittelschmerz. It usually lasts a few hours to a couple of days.\n\nLibido often peaks around this time. Mood effects vary from person to person.',
        },
        {
          title: 'Training & Movement',
          summary: 'Train as you feel. If you play sports with jumping, cutting or pivoting, take your warm-up and landing technique seriously.',
          details: 'Reviews haven\'t found a reliable performance peak around ovulation. Some studies suggest that higher estrogen loosens ligaments slightly and may raise the risk of knee (ACL) injuries in the days around ovulation, though findings are mixed.\n\nA thorough warm-up and good landing technique are sensible at any time.',
          traditional: 'TCM sees this as peak Yang energy, when vigorous movement is appropriate.\n\nAyurveda notes Pitta dominance: heat, intensity and drive. Channel it into strong practice, but don\'t overheat.',
          suggestions: ['Strength training', 'Group fitness', 'Thorough warm-up', 'Landing drills', 'Team sports'],
        },
        {
          title: 'Nutrition',
          summary: 'Prioritise: fibre (vegetables, fruit, whole grains), colourful plants, and omega-3 fats (oily fish, walnuts, flax).',
          details: 'Standard healthy-eating advice applies here, and there\'s no strong evidence for phase-specific foods. Appetite tends to be lower around ovulation for many people.',
          traditional: 'TCM recommends cooling foods to balance peak Yang.\n\nAyurveda suggests Pitta-balancing foods: cooling, sweet and bitter, such as coconut, coriander, cucumber and mint.',
          suggestions: ['Salads', 'Berries', 'Oily fish', 'Colourful vegetables', 'Fresh fruit'],
        },
        {
          title: 'Energy & Social',
          summary: '• Social plans\n• Date nights\n• Creative collaboration\n• Time outdoors',
          details: 'Some people feel more confident and outgoing around ovulation. Research hasn\'t found reliable changes in verbal skills, memory or other thinking skills across the cycle, so there\'s no need to save important meetings for this window.',
        },
        {
          title: 'Meal Timing',
          summary: '• Eat in the way that suits you\n• Go by your hunger',
          details: 'There\'s little research on fasting by cycle phase. Many people notice they\'re less hungry around ovulation.',
        },
        {
          title: 'Fertility',
          summary: '• This is the most fertile time in your cycle\n• Miriam can\'t pinpoint your fertile days\n• Miriam is not a method of contraception',
          details: 'You can get pregnant from sex in the 5 days before ovulation and on the day of ovulation, because sperm can survive for several days. Ovulation timing varies from cycle to cycle, and Miriam only estimates it from your average cycle length.\n\nIf you want to avoid or plan a pregnancy, a doctor, nurse or pharmacist can help you find a reliable method.',
        },
      ],
      keyTakeaways: [
        'Ovulation is usually 12–14 days before your next period, not always on day 14',
        'Warm up well if your sport involves jumping or pivoting',
        'Miriam can\'t predict your fertile days and isn\'t contraception',
      ],
    },
    'Early Luteal': {
      title: 'Early Luteal Phase',
      subtitle: 'Inner Early Autumn',
      icon: 'waningGibbous',
      color: 'from-plum-500 to-plum-600',
      cardBg: 'bg-gradient-to-br from-plum-50 to-plum-100',
      overview: 'After ovulation, the empty follicle becomes the corpus luteum and releases progesterone. Progesterone rises, and estrogen has a smaller second rise. Progesterone raises your body temperature slightly.',
      sections: [
        {
          title: 'How You Might Feel',
          summary: '• Steady energy for many people\n• Appetite starting to increase\n• Feeling a little warmer\n• Some breast tenderness',
          details: 'Progesterone raises body temperature by about 0.3–0.5°C, which is why this phase can feel warmer. Some people find progesterone calming, while others notice little change. Breast tenderness is common as progesterone rises.',
        },
        {
          title: 'Training & Movement',
          summary: 'What works well: your usual training. Strength, steady cardio, pilates, swimming or hiking.\n\nTake care with: long or hard sessions in hot weather. Drink plenty of water.',
          details: 'Research hasn\'t found consistent drops in strength or performance in the luteal phase. Your higher body temperature can make hard efforts in the heat feel tougher, so pace yourself in hot conditions and stay hydrated.',
          traditional: 'TCM: Yang is still present but Qi begins to consolidate, and the expansive energy of ovulation becomes more focused and inward. Moderate movement supports smooth Qi flow.\n\nAyurveda: transitioning from Pitta to Vata, with the fire element cooling and the air element increasing. Steady practice helps you stay grounded.',
          suggestions: ['Strength training', 'Pilates', 'Swimming', 'Steady cardio', 'Hiking'],
        },
        {
          title: 'Nutrition',
          summary: 'Prioritise: satisfying meals with protein, whole carbs (lentils, brown rice, sweet potatoes), healthy fats and vegetables. Magnesium-rich snacks like pumpkin seeds and almonds are a good choice.',
          details: 'Studies suggest people eat about 170 calories a day more on average in the luteal phase than the follicular phase, and resting metabolism may rise slightly, though results vary between studies. Feeling hungrier is normal, so eat to your appetite.',
          traditional: 'TCM: continue nourishing Blood with bone broth, red dates and dark leafy greens, and add warming foods like root vegetables and cooked grains. Citrus, rose tea and fennel are used to keep Qi flowing smoothly.\n\nAyurveda: grounding Vata foods become more important. Warm, cooked, nourishing meals with root vegetables, rice, warming spices and ghee.',
          suggestions: ['Lentils', 'Sweet potatoes', 'Salmon or tofu', 'Nut butters', 'Pumpkin seeds'],
        },
        {
          title: 'Energy & Social',
          summary: '• Finishing projects\n• Detail work and admin\n• Organising and planning\n• Small gatherings with close friends\n• Home projects',
          details: 'Many people feel steady and focused in this phase, before any premenstrual symptoms start. If you tend to get PMS, it can help to plan a lighter week ahead.',
        },
        {
          title: 'Meal Timing',
          summary: '• Pay attention to hunger\n• Regular meals help keep energy steady\n• Snacks are fine',
          details: 'Appetite often increases after ovulation. There\'s little research on fasting by cycle phase, so if you\'re hungry, eat.',
        },
        {
          title: 'Common Experiences',
          summary: '• Bigger appetite\n• Breast tenderness\n• Feeling warmer\n• Sleep changes for some',
          details: 'Progesterone makes some people feel sleepy, while others find their sleep gets lighter closer to their period. Appetite changes and breast tenderness are common and usually ease once your period starts.',
        },
      ],
      keyTakeaways: [
        'Feeling hungrier is normal, so eat to your appetite',
        'You can keep training as usual, with extra care in the heat',
        'A good time to plan ahead if you tend to get PMS',
      ],
    },
    'Late Luteal': {
      title: 'Late Luteal Phase',
      subtitle: 'Inner Late Autumn',
      icon: 'lastQuarter',
      color: 'from-plum-700 to-plum-800',
      cardBg: 'bg-gradient-to-br from-plum-100 to-plum-200',
      overview: 'In the days before your period, if there\'s no pregnancy, progesterone and estrogen fall. This drop is linked to premenstrual symptoms (PMS), which most people who menstruate notice to some degree.',
      sections: [
        {
          title: 'How You Might Feel',
          summary: '• Lower energy\n• Mood swings, irritability or tearfulness\n• Cravings, especially for carbs and sweets\n• Bloating and breast tenderness\n• Wanting to withdraw socially',
          details: 'Falling estrogen and progesterone affect brain chemicals involved in mood, such as serotonin. That\'s thought to be part of why PMS happens, though it isn\'t fully understood, and some people are more sensitive to these changes than others. Your feelings are real and valid.',
        },
        {
          title: 'Training & Movement',
          summary: 'What works well: regular aerobic exercise like brisk walking, cycling or swimming, plus yoga and stretching.\n\nRest days are fine if you feel rough, but staying active through the month can ease PMS.',
          details: 'ACOG recommends regular aerobic exercise to ease PMS, including tiredness and low mood. You don\'t need to avoid strength training or hard sessions: research hasn\'t found that this phase reliably lowers performance. Adjust to how you feel on the day.',
          traditional: 'TCM: Qi and Blood turn inward to prepare for menstruation, so this is seen as a time for consolidation and rest.\n\nAyurveda: Vata is high and rising, so the emphasis is on grounding, warmth and stillness, with gentle, supportive movement.',
          suggestions: ['Brisk walking', 'Cycling', 'Swimming', 'Yoga', 'Stretching'],
        },
        {
          title: 'Nutrition',
          summary: 'Prioritise: complex carbohydrates (oats, whole grain bread, sweet potatoes), calcium-rich foods (yogurt, milk or fortified alternatives, leafy greens) and regular, satisfying meals.\n\nCut back on: salt, sugar, caffeine and alcohol.',
          details: 'This is the standard diet advice for PMS from ACOG. Taking 1,200 mg of calcium a day may reduce physical and mood symptoms for some people, so check with a pharmacist or doctor before starting supplements. Less salt can help with bloating.\n\nCravings are common, and enjoying some of what you crave is fine. Long-term under-eating can disrupt your cycle, so this isn\'t a time to restrict.',
          traditional: 'TCM: deeply nourishing Blood foods like bone broth and dark leafy greens, warming foods like slow-cooked stews and root vegetables, and ginger, rose or citrus peel to keep Qi moving. Cold and raw foods are avoided.\n\nAyurveda: heavier Vata-calming foods such as warm spiced milk, rice pudding and root vegetable curries. Cooked, warm, moist, slightly heavy meals.',
          suggestions: ['Oatmeal', 'Yogurt', 'Sweet potatoes', 'Chickpeas', 'Leafy greens', 'Warming stews'],
        },
        {
          title: 'Energy & Social',
          summary: '• Permission to say no to social plans\n• Early bedtimes\n• Quiet time alone or with people you feel safe with\n• Cozy, comforting activities\n• Letting yourself cry if you need to\n• Gentle self-compassion',
          details: 'Stress tolerance often drops before your period, and small annoyances can feel bigger. Sleep, time outdoors and lightening your load where you can may help.\n\nSome people find it useful to notice what\'s bothering them during this time, then revisit it after their period.',
        },
        {
          title: 'Meal Timing',
          summary: '• Eat regularly (every 3–4 hours)\n• Combine protein with complex carbs\n• Honour your hunger\n• Snacks are fine',
          details: 'Long gaps between meals can leave you tired and irritable, which may add to PMS. There\'s little research on fasting by cycle phase, but regular meals with complex carbs are part of standard PMS advice.',
        },
        {
          title: 'Common Experiences',
          summary: 'Physical: bloating, breast tenderness, acne breakouts, digestive changes, headaches or migraines, tiredness.\n\nEmotional: irritability, tearfulness, anxiety, sadness or low mood.',
          details: 'Bloating: hormone changes can cause water retention, and cutting back on salt may help. Acne: breakouts before a period are common. Headaches: the drop in estrogen is a common trigger for menstrual migraine. Irritability, tearfulness and anxiety are all common PMS symptoms and usually ease within a few days of your period starting.',
        },
      ],
      seeADoctor: [
        'PMS that seriously affects your work, relationships or daily life every month. This may be PMDD (premenstrual dysphoric disorder), a medical condition that is treatable',
        'Low mood or anxiety that doesn\'t lift once your period starts',
        'Any thoughts of harming yourself. Contact a doctor straight away, or call your local emergency number or a crisis line (988 in the US, Samaritans on 116 123 in the UK and Ireland, Lifeline on 13 11 14 in Australia)',
      ],
      keyTakeaways: [
        'Regular exercise, complex carbs and calcium are the best-supported ways to ease PMS',
        'Cutting back on salt, sugar, caffeine and alcohol may help',
        'If PMS seriously affects your life, talk to a doctor. It\'s treatable',
      ],
    },
  };

  // Onboarding Steps
  const OnboardingWelcome = () => (
    <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100 flex items-center justify-center p-6" style={{fontFamily: 'Lexend, sans-serif'}}>
      <div className="max-w-md w-full bg-white rounded-3xl shadow-2xl p-8 space-y-6 border border-plum-200">
        <div className="text-center space-y-4">
          <div className="text-6xl">🌙</div>
          <h1 className="text-4xl font-bold bg-gradient-to-r from-plum-900 to-plum-700 bg-clip-text text-transparent">Welcome</h1>
          <p className="text-xl text-plum-900 leading-relaxed font-medium">
            Your body, your data, your choice
          </p>
          <p className="text-plum-500">
            Understand what may be happening in your body through your cycle, with ideas for movement, food and energy to try along the way.
          </p>
        </div>

        <div className="bg-gradient-to-br from-plum-50 to-peach-50 rounded-2xl p-6 space-y-4 border border-plum-200">
          <div className="pl-4 border-l-2 border-plum-400">
            <h3 className="font-semibold text-plum-900">Privacy First</h3>
            <p className="text-sm text-plum-500">All data stays on your device, under your control</p>
          </div>
          <div className="pl-4 border-l-2 border-peach-400">
            <h3 className="font-semibold text-plum-900">Phase-by-Phase Guide</h3>
            <p className="text-sm text-plum-500">Based on your cycle length and the periods you log</p>
          </div>
        </div>

        <button
          onClick={() => setCurrentStep(1)}
          className="w-full bg-plum-900 text-white py-4 rounded-2xl font-semibold text-lg hover:bg-plum-800 hover:shadow-xl transform hover:scale-105 transition-all"
        >
          Get Started
        </button>
      </div>
    </div>
  );

  const OnboardingPeriodStart = () => (
    <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100 flex items-center justify-center p-6" style={{fontFamily: 'Lexend, sans-serif'}}>
      <div className="max-w-md w-full bg-white rounded-3xl shadow-2xl p-8 space-y-6 border border-plum-200">
        <div className="space-y-2">
          <h2 className="text-2xl font-bold text-plum-900">When did your last period start?</h2>
          <p className="text-plum-500">This helps us understand where you are in your cycle</p>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-plum-900 mb-2">
              First day of bleeding
            </label>
            <input
              type="date"
              value={onboardingData.lastPeriodStart}
              onChange={(e) => setOnboardingData({...onboardingData, lastPeriodStart: e.target.value})}
              max={toLocalDateStr()}
              className="w-full px-4 py-3 border-2 border-plum-200 rounded-xl focus:border-peach-400 focus:ring-2 focus:ring-peach-100 focus:outline-none text-lg"
            />
          </div>
        </div>

        <div className="flex space-x-3">
          <button
            onClick={() => setCurrentStep(0)}
            className="flex-1 bg-plum-50 text-plum-700 py-3 rounded-xl font-semibold hover:bg-plum-100 transition border border-plum-200"
          >
            Back
          </button>
          <button
            onClick={() => setCurrentStep(2)}
            disabled={!onboardingData.lastPeriodStart}
            className="flex-1 bg-plum-900 text-white py-3 rounded-xl font-semibold hover:bg-plum-800 hover:shadow-xl transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );

  const OnboardingPeriodEnd = () => (
    <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100 flex items-center justify-center p-6" style={{fontFamily: 'Lexend, sans-serif'}}>
      <div className="max-w-md w-full bg-white rounded-3xl shadow-2xl p-8 space-y-6 border border-plum-200">
        <div className="space-y-2">
          <h2 className="text-2xl font-bold text-plum-900">When did it end?</h2>
          <p className="text-plum-500">Or approximately how long did it last?</p>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-plum-900 mb-2">
              Last day of bleeding
            </label>
            <input
              type="date"
              value={onboardingData.lastPeriodEnd}
              onChange={(e) => setOnboardingData({...onboardingData, lastPeriodEnd: e.target.value})}
              min={onboardingData.lastPeriodStart}
              max={toLocalDateStr()}
              className="w-full px-4 py-3 border-2 border-plum-200 rounded-xl focus:border-peach-400 focus:ring-2 focus:ring-peach-100 focus:outline-none text-lg"
            />
          </div>

          <div className="bg-peach-50 rounded-xl p-4 border border-peach-200">
            <p className="text-sm text-plum-700 italic">
              If you're not sure of the exact date, that's okay. An estimate helps Miriam work out where you are in your cycle.
            </p>
          </div>
        </div>

        <div className="flex space-x-3">
          <button
            onClick={() => setCurrentStep(1)}
            className="flex-1 bg-plum-50 text-plum-700 py-3 rounded-xl font-semibold hover:bg-plum-100 transition border border-plum-200"
          >
            Back
          </button>
          <button
            onClick={() => setCurrentStep(3)}
            disabled={!onboardingData.lastPeriodEnd}
            className="flex-1 bg-plum-900 text-white py-3 rounded-xl font-semibold hover:bg-plum-800 hover:shadow-xl transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );

  const OnboardingCycleLength = () => (
    <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100 flex items-center justify-center p-6" style={{fontFamily: 'Lexend, sans-serif'}}>
      <div className="max-w-md w-full bg-white rounded-3xl shadow-2xl p-8 space-y-6 border border-plum-200">
        <div className="space-y-2">
          <h2 className="text-2xl font-bold text-plum-900">About your cycle</h2>
          <p className="text-plum-500">Help us understand your typical rhythm</p>
        </div>

        <div className="space-y-6">
          <div>
            <label className="block text-sm font-medium text-plum-900 mb-2">
              Average cycle length (days)
            </label>
            <input
              type="number"
              value={onboardingData.averageCycleLength}
              onChange={(e) => setOnboardingData({...onboardingData, averageCycleLength: parseInt(e.target.value)})}
              min="21"
              max="45"
              className="w-full px-4 py-3 border-2 border-plum-200 rounded-xl focus:border-peach-400 focus:ring-2 focus:ring-peach-100 focus:outline-none text-lg"
            />
            <p className="text-sm text-plum-400 mt-1">From first day of period to first day of next period (typically 21-35 days)</p>
          </div>
        </div>

        <div className="flex space-x-3">
          <button
            onClick={() => setCurrentStep(2)}
            className="flex-1 bg-plum-50 text-plum-700 py-3 rounded-xl font-semibold hover:bg-plum-100 transition border border-plum-200"
          >
            Back
          </button>
          <button
            onClick={() => setCurrentStep(4)}
            className="flex-1 bg-plum-900 text-white py-3 rounded-xl font-semibold hover:bg-plum-800 hover:shadow-xl transition"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );

  const OnboardingContraception = () => (
    <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100 flex items-center justify-center p-6" style={{fontFamily: 'Lexend, sans-serif'}}>
      <div className="max-w-md w-full bg-white rounded-3xl shadow-2xl p-8 space-y-6 border border-plum-200">
        <div className="space-y-2">
          <h2 className="text-2xl font-bold text-plum-900">Are you using hormonal contraception?</h2>
          <p className="text-plum-500">Some methods change your natural hormone cycle, which affects how well Miriam's guidance fits you</p>
        </div>

        <ContraceptionPicker
          value={onboardingData.contraception}
          onChange={(contraception) => setOnboardingData({...onboardingData, contraception})}
        />

        <ContraceptionNotice value={onboardingData.contraception} />

        <div className="flex space-x-3">
          <button
            onClick={() => setCurrentStep(3)}
            className="flex-1 bg-plum-50 text-plum-700 py-3 rounded-xl font-semibold hover:bg-plum-100 transition border border-plum-200"
          >
            Back
          </button>
          <button
            onClick={completeOnboarding}
            disabled={!onboardingData.contraception}
            className="flex-1 bg-plum-900 text-white py-3 rounded-xl font-semibold hover:bg-plum-800 hover:shadow-xl transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Complete Setup
          </button>
        </div>
      </div>
    </div>
  );

  // About/Project Information View
  const AboutView = () => {
    return (
      <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100 pb-32" style={{fontFamily: 'Lexend, sans-serif'}}>
        {/* Header */}
        <div className="bg-white/80 backdrop-blur-sm shadow-sm border-b border-plum-100">
          <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between">
            <h1 className="text-4xl font-bold bg-gradient-to-r from-plum-900 to-plum-700 bg-clip-text text-transparent">
              🌙 miriam
            </h1>
            <button
              onClick={() => setCurrentView('today')}
              className="text-peach-600 hover:text-peach-700 text-sm font-semibold"
            >
              Close
            </button>
          </div>
        </div>

        <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
          {/* Main Content */}
          <div className="bg-white rounded-3xl p-8 shadow-md border border-plum-100 space-y-6">
            <div className="text-center">
              <h2 className="text-3xl font-bold bg-gradient-to-r from-plum-900 to-plum-700 bg-clip-text text-transparent mb-2">
                Your Cycle Guide
              </h2>
              <p className="text-lg text-plum-500 italic">
                Like an older sister with all the tips and tricks, plus what the research does (and doesn't) say.
              </p>
            </div>

            <div className="h-px bg-plum-100"></div>

            <div className="space-y-4 text-plum-700 leading-relaxed">
              <p>
                Miriam helps you understand your body's natural rhythm so you can make kinder, smarter choices about nutrition, training, and how you spend your energy throughout your cycle.
              </p>

              <p>
                No shame, just practical ideas for working <em>with</em> your cycle. Research on cycle-based training and nutrition is still limited, and everyone's body is different, so treat Miriam as a starting point and go with how you actually feel.
              </p>
            </div>

            <div className="h-px bg-plum-100"></div>

            <div className="bg-gradient-to-br from-plum-50 to-peach-50 rounded-xl p-6 border border-plum-200">
              <h3 className="font-bold text-plum-900 mb-3">A note on privacy</h3>
              <p className="text-sm text-plum-700 leading-relaxed">
                Your data never leaves your device. Your body, your data, your choice. Just remember to use the same device each time as Miriam operates on local device storage only, so your logs live where you left them.
              </p>
            </div>

            <div className="h-px bg-plum-100"></div>

            <div className="space-y-3">
              <h3 className="font-bold text-plum-900">Not medical advice</h3>
              <p className="text-sm text-plum-700 leading-relaxed">
                Miriam is an educational tool based on general hormonal patterns. It can't diagnose anything, and it isn't a method of contraception. If you're worried about your periods or your health, talk to a doctor, nurse or pharmacist.
              </p>
            </div>

            <div className="space-y-3">
              <h3 className="font-bold text-plum-900">Sources</h3>
              <p className="text-sm text-plum-700 leading-relaxed">
                Key research reviews and clinical guidance behind Miriam's content:
              </p>
              <ul className="space-y-2 text-sm list-disc pl-5">
                {SOURCES.map((source) => (
                  <li key={source.url}>
                    <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-peach-700 underline hover:text-peach-800">
                      {source.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <button
            onClick={() => setCurrentView('today')}
            className="w-full bg-plum-900 text-white py-4 rounded-2xl font-semibold text-lg hover:bg-plum-800 hover:shadow-xl transform hover:scale-105 transition-all"
          >
            Back to Today
          </button>
        </div>

        <BottomNav active="about" />
      </div>
    );
  };

  // Me/Settings View
  const MeView = () => {
    const [isEditingProfile, setIsEditingProfile] = useState(false);
    const [editedProfile, setEditedProfile] = useState({
      lastPeriodStart: '',
      lastPeriodEnd: '',
      averageCycleLength: 28,
      averagePeriodLength: 5,
      contraception: ''
    });

    const startEditingProfile = () => {
      setEditedProfile({
        lastPeriodStart: userData.profile.lastPeriodStart,
        lastPeriodEnd: userData.profile.lastPeriodEnd,
        averageCycleLength: userData.profile.averageCycleLength,
        averagePeriodLength: userData.profile.averagePeriodLength,
        contraception: normaliseContraception(userData.profile.contraception)
      });
      setIsEditingProfile(true);
    };

    // Changing the period dates updates the period length; it can still be edited by hand
    const updatePeriodDate = (field, value) => {
      const next = { ...editedProfile, [field]: value };
      const length = periodLengthFromDates(next.lastPeriodStart, next.lastPeriodEnd);
      setEditedProfile(length ? { ...next, averagePeriodLength: length } : next);
    };

    const saveProfileEdits = () => {
      const { cycle, period } = sanitiseLengths(editedProfile.averageCycleLength, editedProfile.averagePeriodLength);
      // Keep the latest history entry in step with the edited period dates
      const history = getHistory(userData);
      const last = history.length - 1;
      history[last] = { ...history[last], start: editedProfile.lastPeriodStart, end: editedProfile.lastPeriodEnd || null };
      if (last > 0) {
        const gap = daysBetween(history[last - 1].start, editedProfile.lastPeriodStart);
        history[last - 1] = { ...history[last - 1], cycleLength: gap > 0 ? gap : null };
      }
      const updatedData = {
        ...userData,
        periodHistory: history,
        profile: {
          ...userData.profile,
          ...editedProfile,
          averageCycleLength: cycle,
          statedCycleLength: cycle,
          averagePeriodLength: period
        }
      };
      saveUserData(updatedData);
      setIsEditingProfile(false);
    };

    const exportData = () => {
      const dataStr = JSON.stringify(userData, null, 2);
      const blob = new Blob([dataStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `miriam-cycle-data-${toLocalDateStr()}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    };

    const importData = (event) => {
      const file = event.target.files[0];
      if (!file) return;
      
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const imported = JSON.parse(e.target.result);
          saveUserData(imported);
          alert('Data imported successfully!');
        } catch {
          alert('Error importing data. Please check the file format.');
        }
      };
      reader.readAsText(file);
    };

    const clearAllData = () => {
      if (window.confirm('Are you sure you want to delete all your data? This cannot be undone.')) {
        if (window.confirm('Really delete everything? This is permanent.')) {
          localStorage.removeItem('cycleAppData');
          window.location.reload();
        }
      }
    };

    const history = getHistory(userData);
    const recentPeriods = [...history].reverse().slice(0, HISTORY_WINDOW);

    const undoLatestPeriod = () => {
      if (window.confirm(`Remove the period logged on ${formatLocalDate(history[history.length - 1].start)}?`)) {
        saveUserData(removeLatestPeriod(userData));
      }
    };

    return (
      <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100 pb-32" style={{fontFamily: 'Lexend, sans-serif'}}>
        {/* Header */}
        <div className="bg-white/80 backdrop-blur-sm shadow-sm border-b border-plum-100">
          <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between">
            <h1 className="text-4xl font-bold bg-gradient-to-r from-plum-900 to-plum-700 bg-clip-text text-transparent">
              🌙 miriam
            </h1>
            <button
              onClick={() => setCurrentView('about')}
              className="text-peach-600 hover:text-peach-700 text-sm font-semibold transition"
            >
              About
            </button>
          </div>
        </div>

        <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
          {/* Period history */}
          <div className="bg-white rounded-3xl p-6 shadow-md border border-plum-100">
            <h2 className="text-lg font-bold text-plum-900 mb-1">Your Periods</h2>
            <p className="text-sm text-plum-500 mb-4">
              Logging each period keeps Miriam's predictions in step with your own cycle.
            </p>
            <ul className="divide-y divide-plum-50 text-sm">
              {recentPeriods.map((entry, idx) => {
                const length = periodLengthFromDates(entry.start, entry.end);
                return (
                  <li key={entry.start} className="flex items-center justify-between gap-4 py-2">
                    <div>
                      <p className="font-semibold text-plum-900">{formatLocalDate(entry.start)}</p>
                      <p className="text-plum-500">
                        {length ? `${length}-day period` : 'Period end not logged'}
                        {' · '}
                        {entry.cycleLength ? `${entry.cycleLength}-day cycle` : 'Current cycle'}
                      </p>
                    </div>
                    {idx === 0 && history.length > 1 && (
                      <button onClick={undoLatestPeriod} className="text-xs text-peach-600 hover:text-peach-700 font-semibold">
                        Remove
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Profile Info */}
          <div className="bg-white rounded-3xl p-6 shadow-md border border-plum-100">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-plum-900">Your Profile</h2>
              {!isEditingProfile && (
                <button
                  onClick={startEditingProfile}
                  className="text-sm text-peach-600 hover:text-peach-700 font-semibold"
                >
                  Edit
                </button>
              )}
            </div>

            {!isEditingProfile ? (
              <div className="space-y-2 text-sm">
                <div className="flex justify-between py-2 border-b border-plum-50">
                  <span className="text-plum-500">Average Cycle Length</span>
                  <span className="font-semibold text-plum-900">{userData.profile.averageCycleLength} days</span>
                </div>
                <div className="flex justify-between py-2 border-b border-plum-50">
                  <span className="text-plum-500">Average Period Length</span>
                  <span className="font-semibold text-plum-900">{userData.profile.averagePeriodLength} days</span>
                </div>
                <div className="flex justify-between py-2 border-b border-plum-50">
                  <span className="text-plum-500">Last Period Start</span>
                  <span className="font-semibold text-plum-900">{formatLocalDate(userData.profile.lastPeriodStart)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-plum-50">
                  <span className="text-plum-500">Last Period End</span>
                  <span className="font-semibold text-plum-900">{formatLocalDate(userData.profile.lastPeriodEnd)}</span>
                </div>
                <div className="flex justify-between gap-4 py-2">
                  <span className="text-plum-500">Hormonal Contraception</span>
                  <span className="font-semibold text-plum-900 text-right">{contraceptionLabel(userData.profile.contraception)}</span>
                </div>
                {usesHormonalContraception(userData.profile.contraception) && (
                  <div className="pt-2">
                    <ContraceptionNotice value={userData.profile.contraception} />
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-plum-900 mb-2">Last Period Start</label>
                  <input type="date" value={editedProfile.lastPeriodStart} onChange={(e) => updatePeriodDate('lastPeriodStart', e.target.value)} max={toLocalDateStr()} className="w-full px-4 py-2 border-2 border-plum-200 rounded-xl focus:border-peach-400 focus:ring-2 focus:ring-peach-100 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-plum-900 mb-2">Last Period End</label>
                  <input type="date" value={editedProfile.lastPeriodEnd} onChange={(e) => updatePeriodDate('lastPeriodEnd', e.target.value)} min={editedProfile.lastPeriodStart} max={toLocalDateStr()} className="w-full px-4 py-2 border-2 border-plum-200 rounded-xl focus:border-peach-400 focus:ring-2 focus:ring-peach-100 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-plum-900 mb-2">Average Cycle Length (days)</label>
                  <input type="number" value={editedProfile.averageCycleLength} onChange={(e) => setEditedProfile({...editedProfile, averageCycleLength: parseInt(e.target.value)})} min="21" max="45" className="w-full px-4 py-2 border-2 border-plum-200 rounded-xl focus:border-peach-400 focus:ring-2 focus:ring-peach-100 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-plum-900 mb-2">Average Period Length (days)</label>
                  <input type="number" value={editedProfile.averagePeriodLength} onChange={(e) => setEditedProfile({...editedProfile, averagePeriodLength: parseInt(e.target.value)})} min="1" max="10" className="w-full px-4 py-2 border-2 border-plum-200 rounded-xl focus:border-peach-400 focus:ring-2 focus:ring-peach-100 focus:outline-none" />
                </div>
                <div>
                  <p className="block text-sm font-medium text-plum-900 mb-2">Hormonal contraception</p>
                  <ContraceptionPicker
                    value={editedProfile.contraception}
                    onChange={(contraception) => setEditedProfile({...editedProfile, contraception})}
                  />
                </div>
                <ContraceptionNotice value={editedProfile.contraception} />
                <div className="flex space-x-3 pt-2">
                  <button onClick={() => setIsEditingProfile(false)} className="flex-1 bg-plum-50 text-plum-700 py-3 rounded-xl font-semibold hover:bg-plum-100 transition">Cancel</button>
                  <button onClick={saveProfileEdits} className="flex-1 bg-plum-900 text-white py-3 rounded-xl font-semibold hover:bg-plum-800 hover:shadow-xl transition">Save Changes</button>
                </div>
              </div>
            )}
          </div>

          {/* Privacy */}
          <div className="bg-gradient-to-br from-plum-50 to-peach-50 rounded-3xl p-6 shadow-md border-2 border-plum-200">
            <div className="pl-4 border-l-2 border-plum-400">
              <h3 className="font-bold text-plum-900 mb-2">Your Data is Private</h3>
              <p className="text-sm text-plum-700 leading-relaxed">
                All your data is stored locally on this device. Nothing is sent to any server or cloud service. You have complete control.
              </p>
            </div>
          </div>

          {/* Data Management */}
          <div className="bg-white rounded-3xl p-6 shadow-md border border-plum-100 space-y-4">
            <h2 className="text-lg font-bold text-plum-900">Data Management</h2>

            <div className="space-y-3">
              <button
                onClick={exportData}
                className="w-full flex items-center justify-between p-4 bg-plum-50 hover:bg-plum-100 rounded-xl border border-plum-200 transition"
              >
                <div className="text-left">
                  <p className="font-semibold text-plum-900">Export Data</p>
                  <p className="text-xs text-plum-500">Download a backup file</p>
                </div>
                <span className="text-peach-600">→</span>
              </button>

              <label className="w-full flex items-center justify-between p-4 bg-plum-50 hover:bg-plum-100 rounded-xl border border-plum-200 transition cursor-pointer">
                <div className="text-left">
                  <p className="font-semibold text-plum-900">Import Data</p>
                  <p className="text-xs text-plum-500">Restore from a backup file</p>
                </div>
                <span className="text-peach-600">→</span>
                <input type="file" accept=".json" onChange={importData} className="hidden" />
              </label>

              <button
                onClick={clearAllData}
                className="w-full flex items-center justify-between p-4 bg-red-50 hover:bg-red-100 rounded-xl border border-red-200 transition"
              >
                <div className="text-left">
                  <p className="font-semibold text-red-900">Clear All Data</p>
                  <p className="text-xs text-red-600">Permanently delete everything</p>
                </div>
                <span className="text-red-600">→</span>
              </button>
            </div>
          </div>
        </div>

        <BottomNav active="me" />
      </div>
    );
  };

  // Cycle Calendar View
  const CycleView = () => {
    const { cycle: cycleLength, period: periodLength } = sanitiseLengths(
      userData.profile.averageCycleLength,
      userData.profile.averagePeriodLength
    );
    const phaseRanges = getPhaseRanges(cycleLength, periodLength);
    const phaseKeys = {
      'Menstrual': 'menstrual', 'Follicular': 'follicular', 'Ovulatory': 'ovulatory',
      'Early Luteal': 'early-luteal', 'Late Luteal': 'late-luteal'
    };
    const legendColors = {
      'Menstrual': '#7B4392', 'Follicular': '#FFDAB9', 'Ovulatory': '#E08C34',
      'Early Luteal': '#E9D8E6', 'Late Luteal': '#D4B5D0'
    };

    // Show the cycle containing today (see getCycleStatus). When a period is
    // late, the current cycle is extended up to today instead of wrapping.
    const status = getCycleStatus(userData.profile);
    const getCurrentCycle = () => {
      const days = [];
      const todayStr = toLocalDateStr();
      const cycleStartStr = status.cycleStart;

      for (let cycleDay = 1; cycleDay <= status.daysShown; cycleDay++) {
        const dateStr = addDays(cycleStartStr, cycleDay - 1);
        const date = parseLocalDate(dateStr);
        const isToday = dateStr === todayStr;
        const isPast = dateStr < todayStr;
        const { phase: phaseName } = getPhaseForCycleDay(cycleDay, cycleLength, periodLength);

        days.push({
          cycleDay,
          date,
          dateStr,
          dayNum: date.getDate(),
          monthShort: date.toLocaleDateString('en-US', { month: 'short' }),
          dayName: date.toLocaleDateString('en-US', { weekday: 'short' }),
          isToday,
          isPast,
          phase: phaseKeys[phaseName],
          phaseName,
        });
      }

      return days;
    };

    const cycleDays = getCurrentCycle();

    return (
      <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100 pb-32" style={{fontFamily: 'Lexend, sans-serif'}}>
        {/* Header */}
        <div className="bg-white/80 backdrop-blur-sm shadow-sm border-b border-plum-100">
          <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between">
            <h1 className="text-4xl font-bold bg-gradient-to-r from-plum-900 to-plum-700 bg-clip-text text-transparent">
              🌙 miriam
            </h1>
            <button
              onClick={() => setCurrentView('about')}
              className="text-peach-600 hover:text-peach-700 text-sm font-semibold transition"
            >
              About
            </button>
          </div>
        </div>

        <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
          {/* Phase Color Key - Compact */}
          <div className="bg-white rounded-2xl p-4 shadow-md border border-plum-100" style={{fontFamily: 'system-ui, -apple-system, sans-serif'}}>
            <h3 className="font-bold text-plum-900 mb-3 text-xs">Cycle Phases</h3>
            <div className="flex flex-wrap gap-3">
              {PHASE_ORDER.filter((p) => phaseRanges[p].start <= phaseRanges[p].end).map((p) => (
                <div key={p} className="flex items-center space-x-2">
                  <div className="w-4 h-4 rounded" style={{backgroundColor: legendColors[p]}}></div>
                  <p className="text-[10px] text-plum-700">
                    {p} ({phaseRanges[p].start}{phaseRanges[p].end > phaseRanges[p].start ? `-${phaseRanges[p].end}` : ''})
                  </p>
                </div>
              ))}
            </div>
          </div>

          {status.status === 'late' && (
            <div className="bg-peach-50 border border-peach-200 rounded-2xl p-4 text-sm text-plum-700">
              {status.daysLate === 0
                ? 'Your period is due today.'
                : `Your period is ${pluralDays(status.daysLate)} later than expected, so this cycle is shown running long.`}
              {' '}Log it on the Today tab when it starts.
            </div>
          )}
          {status.status === 'estimated' && (
            <div className="bg-peach-50 border border-peach-200 rounded-2xl p-4 text-sm text-plum-700">
              No period logged since {formatShortDate(userData.profile.lastPeriodStart)}, so this calendar is a rough estimate. Log your latest period on the Today tab.
            </div>
          )}

          {/* Calendar Grid */}
          <div className="bg-white rounded-2xl p-5 shadow-md border border-plum-100" style={{fontFamily: 'system-ui, -apple-system, sans-serif'}}>
            <div className="grid grid-cols-7 gap-2">
              {cycleDays.map((day) => {
                const bgColors = {
                  'menstrual': '#7B4392',
                  'follicular': '#FFDAB9',
                  'ovulatory': '#E08C34',
                  'early-luteal': '#E9D8E6',
                  'late-luteal': '#D4B5D0',
                  'luteal': '#E9D8E6'
                };

                const textColor = (day.phase === 'menstrual' || day.phase === 'ovulatory') ? '#FFFFFF' : '#362051';

                return (
                  <div
                    key={day.cycleDay}
                    style={{
                      backgroundColor: bgColors[day.phase],
                      color: textColor
                    }}
                    className={`
                      rounded-xl p-2 relative min-h-[70px] flex items-center justify-center
                      ${day.isToday ? 'ring-4 ring-peach-400 shadow-xl scale-105' : 'shadow-md'}
                      ${day.isPast ? 'opacity-60' : ''}
                      transition-all
                    `}
                  >
                    <div className="absolute left-1 top-1 text-[10px] font-semibold opacity-70">
                      {day.cycleDay}
                    </div>

                    <div className="text-center">
                      <p className="text-xl font-bold leading-none">{day.dayNum}</p>
                      <p className="text-[10px] mt-0.5 opacity-75">{day.monthShort}</p>
                    </div>

                    {day.isToday && (
                      <div className="absolute -top-1 -right-1 bg-peach-600 text-white text-[10px] px-2 py-0.5 rounded-full font-bold">
                        NOW
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <BottomNav active="cycle" />
      </div>
    );
  };

  // Today View
  const TodayView = () => {
    const phaseInfo = calculatePhase();
    // Today's check-in only adjusts the guidance on screen; it is never saved
    const [checkIn, setCheckIn] = useState({});
    const guidance = phaseInfo ? getGuidance(phaseInfo.phase, checkIn) : null;

    const [expandedCard, setExpandedCard] = useState(null);

    if (!phaseInfo) return null;

    const phaseToMoon = {
      'Menstrual': 'new', 'Follicular': 'waxingCrescent', 'Ovulatory': 'full',
      'Early Luteal': 'waningGibbous', 'Late Luteal': 'lastQuarter', 'Luteal': 'waningGibbous'
    };

    const GuidanceCard = ({ title, category, data }) => (
      <div className="bg-white rounded-2xl p-5 shadow-md border border-plum-100 hover:shadow-lg transition">
        <h4 className="font-bold text-lg text-plum-900 tracking-tight">{title}</h4>
        <p className="text-plum-700 mt-2 leading-relaxed">
          {data.message}
        </p>
        {data.modifier && (
          <p className="text-peach-700 mt-2 text-sm bg-peach-50 rounded-lg p-3 border border-peach-200">
            <strong>Why:</strong> {data.modifier}
          </p>
        )}
        <button
          onClick={() => setExpandedCard(expandedCard === category ? null : category)}
          className="text-peach-600 hover:text-peach-700 text-sm font-medium mt-3 flex items-center space-x-1"
        >
          <span>{expandedCard === category ? '▼' : '▶'}</span>
          <span>{expandedCard === category ? 'Hide' : 'Why this matters'}</span>
        </button>
        {expandedCard === category && (
          <div className="mt-3 bg-plum-50 rounded-xl p-4 space-y-2 border border-plum-100">
            <p className="text-sm text-plum-900">
              <strong>The Science:</strong> {data.science}
            </p>
            {data.suggestions && (
              <div className="mt-2">
                <p className="text-sm font-semibold text-plum-900 mb-1">Try:</p>
                <div className="flex flex-wrap gap-2">
                  {data.suggestions.map((suggestion, idx) => (
                    <span key={idx} className="text-xs bg-white text-plum-700 px-3 py-1 rounded-full border border-plum-200">
                      {suggestion}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );

    return (
      <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100" style={{fontFamily: 'Lexend, sans-serif'}}>
        <div className="bg-white/80 backdrop-blur-sm shadow-sm border-b border-plum-100">
          <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between">
            <h1 className="text-4xl font-bold bg-gradient-to-r from-plum-900 to-plum-700 bg-clip-text text-transparent">
              🌙 miriam
            </h1>
            <button
              onClick={() => setCurrentView('about')}
              className="text-peach-600 hover:text-peach-700 text-sm font-semibold transition"
            >
              About
            </button>
          </div>
        </div>

        <div className="max-w-4xl mx-auto px-6 py-8 space-y-6 pb-32">
          <div className={`bg-gradient-to-r ${phaseInfo.phaseColor} rounded-3xl p-8 text-white shadow-xl`}>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-white/80 text-sm font-medium">
                    {phaseInfo.status === 'late'
                      ? `Day ${phaseInfo.cycleDay} · ${phaseInfo.daysLate === 0 ? 'Period due today' : `Period ${pluralDays(phaseInfo.daysLate)} late`}`
                      : `Day ${phaseInfo.cycleDay} of ${phaseInfo.cycleLength}${phaseInfo.status === 'estimated' ? ' (estimated)' : ''}`}
                  </p>
                  <h2 className="text-4xl font-bold mt-1">{phaseInfo.phase} Phase</h2>
                  <p className="text-white/90 mt-2">
                    {phaseInfo.status === 'late'
                      ? 'Your period may start any day'
                      : phaseInfo.status === 'estimated'
                        ? `No period logged since ${formatShortDate(userData.profile.lastPeriodStart)}, so this is a rough estimate`
                        : `Day ${phaseInfo.phaseDay} of this phase`}
                  </p>
                </div>
                <span className="text-6xl">{moonEmojis[phaseToMoon[phaseInfo.phase]]}</span>
              </div>
            </div>
          </div>

          <PeriodTracker userData={userData} onUpdate={saveUserData} />

          <div className="bg-white rounded-2xl p-5 shadow-md border border-plum-100 space-y-3">
            <div>
              <h3 className="font-bold text-lg text-plum-900">How are you today?</h3>
              <p className="text-sm text-plum-500">Tap any that apply to adjust today's guidance. This isn't saved.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {CHECK_IN_OPTIONS.map(({ key, label }) => (
                <button
                  key={key}
                  aria-pressed={Boolean(checkIn[key])}
                  onClick={() => setCheckIn({ ...checkIn, [key]: !checkIn[key] })}
                  className={`px-4 py-2 rounded-full text-sm font-medium transition ${
                    checkIn[key]
                      ? 'bg-plum-900 text-white shadow'
                      : 'bg-plum-50 text-plum-700 hover:bg-plum-100 border border-plum-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            <h3 className="text-xl font-bold text-plum-900">Today's Guidance</h3>

            <div className="space-y-4">
              <GuidanceCard title="Training" category="training" data={guidance.training} />
              <GuidanceCard title="Nutrition" category="nutrition" data={guidance.nutrition} />
              <GuidanceCard title="Energy & Social" category="energy" data={guidance.energy} />
              <GuidanceCard title="Meal Times" category="fasting" data={guidance.fasting} />
            </div>
          </div>
        </div>

        <BottomNav active="today" />
      </div>
    );
  };

  // Bottom navigation shared by every main view
  const BottomNav = ({ active }) => (
    <div className="fixed bottom-0 left-0 right-0 bg-white/90 backdrop-blur-sm border-t border-plum-100 shadow-lg">
      <div className="max-w-4xl mx-auto px-4 py-3">
        <div className="flex justify-between items-center gap-2">
          <button onClick={() => setCurrentView('today')} className={`flex-1 flex flex-col items-center py-2 rounded-lg transition ${active === 'today' ? 'text-peach-600 bg-peach-50' : 'text-plum-400 hover:text-peach-600 hover:bg-peach-50'}`}>
            <span className={`text-xs ${active === 'today' ? 'font-semibold' : 'font-medium'} mt-1`}>Today</span>
          </button>
          <button onClick={() => setCurrentView('cycle')} className={`flex-1 flex flex-col items-center py-2 rounded-lg transition ${active === 'cycle' ? 'text-peach-600 bg-peach-50' : 'text-plum-400 hover:text-peach-600 hover:bg-peach-50'}`}>
            <span className={`text-xs ${active === 'cycle' ? 'font-semibold' : 'font-medium'} mt-1`}>Cycle</span>
          </button>
          <button onClick={() => { setCurrentView('learn'); setLearnPhase(null); }} className={`flex-1 flex flex-col items-center py-2 rounded-lg transition ${active === 'learn' ? 'text-peach-600 bg-peach-50' : 'text-plum-400 hover:text-peach-600 hover:bg-peach-50'}`}>
            <span className={`text-xs ${active === 'learn' ? 'font-semibold' : 'font-medium'} mt-1`}>Learn</span>
          </button>
          <button onClick={() => setCurrentView('me')} className={`flex-1 flex flex-col items-center py-2 rounded-lg transition ${active === 'me' ? 'text-peach-600 bg-peach-50' : 'text-plum-400 hover:text-peach-600 hover:bg-peach-50'}`}>
            <span className={`text-xs ${active === 'me' ? 'font-semibold' : 'font-medium'} mt-1`}>Me</span>
          </button>
        </div>
      </div>
    </div>
  );

  // Phase day ranges for this user's cycle (Learn tab labels)
  const userPhaseRanges = userData?.profile
    ? getPhaseRanges(userData.profile.averageCycleLength, userData.profile.averagePeriodLength)
    : getPhaseRanges(DEFAULT_CYCLE_LENGTH, DEFAULT_PERIOD_LENGTH);

  // Learn landing page
  const LearnView = () => {
    const phases = PHASE_ORDER;

    return (
      <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100 pb-28" style={{fontFamily: 'Lexend, sans-serif'}}>
        <div className="bg-white/80 backdrop-blur-sm shadow-sm border-b border-plum-100">
          <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between">
            <h1 className="text-4xl font-bold bg-gradient-to-r from-plum-900 to-plum-700 bg-clip-text text-transparent">
              🌙 miriam
            </h1>
            <button
              onClick={() => setCurrentView('about')}
              className="text-peach-600 hover:text-peach-700 text-sm font-semibold transition"
            >
              About
            </button>
          </div>
        </div>

        <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
          <div className="text-center space-y-2">
            <h2 className="text-3xl font-bold bg-gradient-to-r from-plum-900 to-plum-700 bg-clip-text text-transparent">Learn</h2>
            <p className="text-plum-500">Understand your cycle, phase by phase</p>
          </div>

          <div className="space-y-4">
            {phases.map((phaseName) => {
              const guide = phaseGuides[phaseName];
              return (
                <button
                  key={phaseName}
                  onClick={() => setLearnPhase(phaseName)}
                  className={`w-full ${guide.cardBg} rounded-3xl p-6 shadow-md border border-plum-100 text-left hover:shadow-lg transition-all hover:scale-[1.02]`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-4 flex-1">
                      <span className="text-4xl">{moonEmojis[guide.icon]}</span>
                      <div className="flex-1">
                        <h3 className="text-lg font-bold text-plum-900">{guide.title}</h3>
                        <p className="text-sm text-peach-600 font-medium">{guide.subtitle}</p>
                        <p className="text-xs text-plum-400 mt-1">{formatPhaseRange(userPhaseRanges[phaseName])}</p>
                      </div>
                    </div>
                    <span className="text-plum-400 text-xl ml-2">›</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="bg-gradient-to-br from-plum-50 to-peach-50 rounded-3xl p-6 border border-plum-200 space-y-2">
            <h3 className="text-lg font-bold text-plum-900">About these guides</h3>
            <p className="text-sm text-plum-700 leading-relaxed">
              The guides describe typical hormone patterns across a cycle where you ovulate. Research on adapting training and food to your cycle is still limited and often mixed, so treat the suggestions as ideas to try and go with how you actually feel.
            </p>
            <p className="text-sm text-plum-700 leading-relaxed">
              Sections marked <span className="font-semibold">Traditional perspectives</span> come from Traditional Chinese Medicine and Ayurveda. They're shared for interest, not as scientific evidence. Sources are listed on the About page.
            </p>
          </div>

          <SeeADoctorCard items={GENERAL_DOCTOR_SIGNS} footer={CRISIS_NOTE} />
        </div>

        <BottomNav active="learn" />
      </div>
    );
  };

  // Phase guide detail page
  const PhaseGuideView = () => {
    const [expandedSections, setExpandedSections] = useState([]);
    const guide = phaseGuides[learnPhase];

    if (!guide) return null;

    const toggleSection = (index) => {
      setExpandedSections((prev) =>
        prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]
      );
    };

    return (
      <div className="min-h-screen bg-gradient-to-br from-plum-50 via-peach-50 to-plum-100 pb-28" style={{fontFamily: 'Lexend, sans-serif'}}>
        <div className="bg-white/80 backdrop-blur-sm shadow-sm border-b border-plum-100">
          <div className="max-w-4xl mx-auto px-6 py-4 flex items-center justify-between">
            <button
              onClick={() => setLearnPhase(null)}
              className="text-peach-600 hover:text-peach-700 font-semibold transition flex items-center space-x-1"
            >
              <span>←</span>
              <span>Back</span>
            </button>
            <button
              onClick={() => setCurrentView('about')}
              className="text-peach-600 hover:text-peach-700 text-sm font-semibold transition"
            >
              About
            </button>
          </div>
        </div>

        <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
          {/* Hero card */}
          <div className={`bg-gradient-to-r ${guide.color} rounded-3xl p-8 text-white shadow-xl`}>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-white/80 text-sm font-medium">{formatPhaseRange(userPhaseRanges[learnPhase])}</p>
                <h2 className="text-3xl font-bold mt-1">{guide.title}</h2>
                <p className="text-white/90 mt-1 text-lg">{guide.subtitle}</p>
              </div>
              <span className="text-6xl">{moonEmojis[guide.icon]}</span>
            </div>
          </div>

          {/* Overview */}
          <div className="bg-white rounded-3xl p-6 shadow-md border border-plum-100">
            <h3 className="text-lg font-bold text-plum-900 mb-3">Overview</h3>
            <p className="text-plum-700 leading-relaxed">{guide.overview}</p>
          </div>

          {/* Sections */}
          {guide.sections.map((section, index) => (
            <div key={index} className="bg-white rounded-3xl shadow-md border border-plum-100 overflow-hidden">
              <div className="p-6">
                <h4 className="text-lg font-bold text-plum-900 mb-3">{section.title}</h4>
                <p className="text-plum-700 leading-relaxed whitespace-pre-line">{section.summary}</p>

                <button
                  onClick={() => toggleSection(index)}
                  className="text-peach-600 hover:text-peach-700 text-sm font-medium mt-4 flex items-center space-x-1"
                >
                  <span>{expandedSections.includes(index) ? '▲' : '▼'}</span>
                  <span>{expandedSections.includes(index) ? 'Show less' : 'Learn more'}</span>
                </button>

                {expandedSections.includes(index) && (
                  <div className="mt-4 bg-plum-50 rounded-xl p-4 space-y-3 border border-plum-100">
                    <p className="text-sm text-plum-900 leading-relaxed whitespace-pre-line">{section.details}</p>
                    {section.traditional && <TraditionalPerspective text={section.traditional} />}
                    {section.suggestions && section.suggestions.length > 0 && (
                      <div>
                        <p className="text-sm font-semibold text-plum-900 mb-2">Try:</p>
                        <div className="flex flex-wrap gap-2">
                          {section.suggestions.map((suggestion, idx) => (
                            <span key={idx} className="bg-white text-plum-700 px-3 py-1 rounded-xl text-sm border border-plum-200">
                              {suggestion}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}

          {guide.seeADoctor && (
            <SeeADoctorCard
              items={guide.seeADoctor}
              footer="You know your body best. If something feels wrong, it's always okay to get it checked."
            />
          )}

          {/* Key Takeaways */}
          <div className="bg-gradient-to-br from-plum-50 to-peach-50 rounded-3xl p-6 shadow-md border border-plum-200">
            <h3 className="text-lg font-bold text-plum-900 mb-4">Key Takeaways</h3>
            <ul className="space-y-3">
              {guide.keyTakeaways.map((takeaway, idx) => (
                <li key={idx} className="flex items-start space-x-3">
                  <span className="text-peach-600 mt-0.5">✓</span>
                  <span className="text-plum-900">{takeaway}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <BottomNav active="learn" />
      </div>
    );
  };

  if (!userData) {
    if (currentStep === 0) return <OnboardingWelcome />;
    if (currentStep === 1) return <OnboardingPeriodStart />;
    if (currentStep === 2) return <OnboardingPeriodEnd />;
    if (currentStep === 3) return <OnboardingCycleLength />;
    if (currentStep === 4) return <OnboardingContraception />;
  }

  if (currentView === 'about') return <AboutView />;
  if (currentView === 'cycle') return <CycleView />;
  if (currentView === 'learn') {
    if (learnPhase) return <PhaseGuideView />;
    return <LearnView />;
  }
  if (currentView === 'me') return <MeView />;
  if (currentView === 'today') return <TodayView />;
  
  return <TodayView />;
};

export default CycleApp;
