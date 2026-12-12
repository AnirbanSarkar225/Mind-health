import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import useESP32Data from '../hooks/useESP32Data';
import {
  FiActivity,
  FiClock,
  FiCheckCircle,
  FiArrowLeft,
  FiWifi,
  FiWifiOff,
  FiCpu,
  FiDroplet,
  FiSliders,
  FiChevronDown,
  FiChevronUp,
  FiRefreshCw,
  FiArrowRight,
  FiZap,
  FiRotateCcw,
} from 'react-icons/fi';
import { FaBrain, FaHeartPulse } from 'react-icons/fa6';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import './HardwareAnalysis.css';

const BAR_COLORS = ['var(--red-soft)', 'var(--blue-soft)', 'var(--amber-soft)', 'var(--green-soft)'];
const BAR_LABELS = ['Anxiety', 'Depression', 'Stress', 'Equilibrium'];

const PRESETS = [
  {
    id: 'calm',
    label: 'Calm Focus',
    values: { attention: 72, alpha: 48, beta: 18, theta: 24, bpm: 66, spo2: 98, hrv_sdnn: 64 },
  },
  {
    id: 'stressed',
    label: 'High Stress',
    values: { attention: 45, alpha: 14, beta: 58, theta: 12, bpm: 104, spo2: 97, hrv_sdnn: 24 },
  },
  {
    id: 'meditative',
    label: 'Deep Alpha',
    values: { attention: 84, alpha: 62, beta: 12, theta: 38, bpm: 60, spo2: 99, hrv_sdnn: 78 },
  },
];

const CHART_SERIES = [
  { key: 'alpha', label: 'Alpha (8-13Hz)', color: '#10B981' },
  { key: 'beta', label: 'Beta (13-30Hz)', color: '#F59E0B' },
  { key: 'theta', label: 'Theta (4-8Hz)', color: '#3B82F6' },
  { key: 'attention', label: 'Attention', color: '#8B5CF6', dashed: true },
  { key: 'bpm', label: 'Heart Rate', color: '#EF4444' },
];

export default function HardwareAnalysis() {
  const navigate = useNavigate();

  // ── Live ESP32 data via WebSocket ────────────────────────────────────────
  const { latestData, classification: liveClassification, history, connectionStatus, isLive, reconnect } = useESP32Data({ maxHistory: 120 });

  // ── Signals (starts clean at 0, only live numbers displayed) ──────────────
  const [signals, setSignals] = useState({
    attention: 0,
    meditation: 0,
    alpha: 0,
    beta: 0,
    theta: 0,
    baRatio: 0,
    bpm: 0,
    spo2: 0,
    hrv_sdnn: 0,
    finger: 0,
    measuring: 0,
    ready: 0,
  });
  const [classification, setClassification] = useState(null);
  const [useML, setUseML] = useState(true);
  const [lang, setLang] = useState('en');
  const [savedMessage, setSavedMessage] = useState('');
  const [manualCalibrationOpen, setManualCalibrationOpen] = useState(null);
  const showCalibration = manualCalibrationOpen ?? !isLive;
  const [hiddenSeries, setHiddenSeries] = useState({});

  // ── LLM State ────────────────────────────────────────────────────────────
  const [llmAvailable, setLlmAvailable] = useState(false);
  const [neuralInsight, setNeuralInsight] = useState(null);
  const [llmCalibration, setLlmCalibration] = useState(null);
  const [useLLMCalibration, setUseLLMCalibration] = useState(true);
  const [insightLoading, setInsightLoading] = useState(false);

  // Check LLM availability on mount
  useEffect(() => {
    api.llmStatus()
      .then((d) => setLlmAvailable(d.available))
      .catch(() => setLlmAvailable(false));
  }, []);

  // Auto-populate signals from live ESP32 data (pure live numbers, zero stock defaults)
  useEffect(() => {
    if (isLive && latestData) {
      setSignals({
        attention: latestData.attention ?? 0,
        meditation: latestData.meditation ?? 0,
        alpha: latestData.alpha ?? 0,
        beta: latestData.beta ?? 0,
        theta: latestData.theta ?? 0,
        baRatio: latestData.ba_ratio ?? 0,
        bpm: latestData.bpm ?? 0,
        spo2: latestData.spo2 ?? 0,
        hrv_sdnn: latestData.hrv_sdnn ?? 0,
        finger: latestData.finger ?? 0,
        measuring: latestData.measuring ?? 0,
        ready: latestData.ready ?? 0,
      });
    }
  }, [isLive, latestData]);

  // Auto-classify from live data
  useEffect(() => {
    if (liveClassification) {
      setClassification(liveClassification);
    } else if (isLive) {
      setClassification(null);
    }
  }, [liveClassification, isLive]);

  const updateSignal = (key, val) => {
    setSignals((prev) => {
      const next = { ...prev, [key]: val };
      if (key === 'alpha' || key === 'beta') {
        const a = key === 'alpha' ? val : next.alpha;
        const b = key === 'beta' ? val : next.beta;
        next.baRatio = +(b / (a || 0.001)).toFixed(2);
      }
      return next;
    });
  };

  const applyPreset = (values) => {
    if (isLive) return;
    setSignals((prev) => ({
      ...prev,
      ...values,
      baRatio: +(values.beta / (values.alpha || 0.001)).toFixed(2),
    }));
  };

  const resetSignals = () => {
    if (isLive) return;
    setSignals((prev) => ({
      ...prev,
      attention: 0,
      meditation: 0,
      alpha: 0,
      beta: 0,
      theta: 0,
      baRatio: 0,
      bpm: 0,
      spo2: 0,
      hrv_sdnn: 0,
    }));
    setClassification(null);
    setNeuralInsight(null);
    setLlmCalibration(null);
  };

  const toggleSeries = (key) => {
    setHiddenSeries((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const runClassification = async () => {
    try {
      const result = await api.classify({
        attention: signals.attention,
        meditation: signals.meditation,
        alpha: signals.alpha,
        beta: signals.beta,
        theta: signals.theta,
        baRatio: signals.baRatio,
        useML,
      });
      setClassification(result);

      if (useLLMCalibration && llmAvailable) {
        api.llmCalibrate({
          signals,
          ruleState: result.state,
          mlState: result.state,
          confidence: result.confidence,
        }).then((cal) => {
          if (cal && !cal.fallback) setLlmCalibration(cal);
        }).catch(() => {});
      }

      await api.saveSessions({
        bpm: signals.bpm || 0,
        spo2: signals.spo2 || 0,
        attention: signals.attention,
        meditation: signals.meditation,
        alpha: signals.alpha,
        beta: signals.beta,
        theta: signals.theta,
        baRatio: signals.baRatio,
        state: result.state,
        method: isLive ? 'BioAmp + MAX30102 Live Telemetry' : (result.method || 'BioAmp Hardware Stream'),
        confidence: Math.min(0.80, result.confidence || 0.80),
      });
      setSavedMessage(isLive ? 'Live telemetry saved' : 'Session saved to history');
      setTimeout(() => setSavedMessage(''), 4000);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchNeuralInsight = async () => {
    if (!llmAvailable) return;
    setInsightLoading(true);
    try {
      const res = await api.llmAnalyze({
        signals,
        answers: {},
        state: classification?.state || 'unknown',
        description: `Live Biosignal reading - Heart Rate: ${signals.bpm ? `${signals.bpm} BPM` : 'N/A'}, SpO2: ${signals.spo2 ? `${signals.spo2}%` : 'N/A'}, Attention: ${signals.attention}, Meditation: ${signals.meditation}, Alpha: ${signals.alpha}μV, Beta: ${signals.beta}μV, Theta: ${signals.theta}μV, B/A Ratio: ${signals.baRatio}`,
      });
      if (res && !res.fallback) {
        setNeuralInsight(res);
      }
    } catch (e) {
      console.error('Neural insight error:', e);
    }
    setInsightLoading(false);
  };

  const verse = classification?.verse;
  const statusPillClass = isLive
    ? 'hw-pill hw-pill-live'
    : connectionStatus === 'reconnecting'
      ? 'hw-pill hw-pill-reconnecting'
      : 'hw-pill hw-pill-standby';
  const statusDotColor = isLive ? '#10B981' : connectionStatus === 'reconnecting' ? '#F59E0B' : '#94A3B8';
  const statusText = isLive ? 'ESP32 Live' : connectionStatus === 'reconnecting' ? 'Reconnecting' : 'ESP32 Standby';

  // Prepare chart data
  const chartData = history.slice(-60).map((r, i) => ({
    idx: i,
    alpha: r.alpha?.toFixed(1) ?? 0,
    beta: r.beta?.toFixed(1) ?? 0,
    theta: r.theta?.toFixed(1) ?? 0,
    attention: r.attention?.toFixed(0) ?? 0,
    bpm: r.bpm && r.bpm > 0 ? Number(r.bpm.toFixed(0)) : null,
    spo2: r.spo2 && r.spo2 > 0 ? Number(r.spo2.toFixed(0)) : null,
  }));

  // Cardiovascular qualitative status based on live ESP32 hardware state
  const getBpmStatus = (bpm, finger, measuring) => {
    if (isLive && (!finger || finger === 0)) return { text: 'Place finger on MAX30102', color: 'var(--text-muted)' };
    if (isLive && measuring === 1) return { text: 'Measuring pulse waveform...', color: '#D97706' };
    if (!bpm || bpm <= 0) return { text: isLive ? 'Acquiring pulse...' : 'Awaiting input', color: 'var(--text-muted)' };
    if (bpm < 60) return { text: 'Resting Bradycardia (<60)', color: '#3B82F6' };
    if (bpm <= 100) return { text: 'Normal Resting (60–100)', color: '#10B981' };
    return { text: 'Elevated Pulse (>100)', color: '#EF4444' };
  };

  const getSpo2Status = (spo2, finger, measuring) => {
    if (isLive && (!finger || finger === 0)) return { text: 'Waiting for finger contact', color: 'var(--text-muted)' };
    if (isLive && measuring === 1) return { text: 'Reading optical absorption...', color: '#D97706' };
    if (!spo2 || spo2 <= 0) return { text: isLive ? 'Calculating saturation...' : 'Awaiting input', color: 'var(--text-muted)' };
    if (spo2 >= 95) return { text: 'Optimal Oxygenation (95–100%)', color: '#10B981' };
    if (spo2 >= 90) return { text: 'Mild Hypoxia (90–94%)', color: '#D97706' };
    return { text: 'Low Saturation (<90%)', color: '#EF4444' };
  };

  const getHrvStatus = (hrv, finger, measuring) => {
    if (isLive && (!finger || finger === 0)) return { text: 'Awaiting sensor contact', color: 'var(--text-muted)' };
    if (isLive && measuring === 1) return { text: 'Sampling beat intervals...', color: '#D97706' };
    if (!hrv || hrv <= 0) return { text: isLive ? 'Accumulating intervals...' : 'Awaiting input', color: 'var(--text-muted)' };
    if (hrv >= 50) return { text: 'Healthy Vagal Tone', color: '#10B981' };
    if (hrv >= 30) return { text: 'Moderate Autonomic Tone', color: '#D97706' };
    return { text: 'Sympathetic Dominance', color: '#EF4444' };
  };

  const bpmInfo = getBpmStatus(signals.bpm, signals.finger, signals.measuring);
  const spo2Info = getSpo2Status(signals.spo2, signals.finger, signals.measuring);
  const hrvInfo = getHrvStatus(signals.hrv_sdnn, signals.finger, signals.measuring);

  // BioAmp floating ADC noise detection
  const bioampNoise = isLive && signals.beta > 70 && signals.attention >= 100 && signals.alpha < 15;

  const formatNum = (val) => (typeof val === 'number' && val % 1 !== 0 ? val.toFixed(1) : val);

  return (
    <div className="hw-page">
      {/* ── Minimal Top Bar ───────────────────────────────────── */}
      <header className="hw-topbar">
        <div className="hw-topbar-left">
          <button className="hw-breadcrumb-btn" onClick={() => navigate('/')}>
            <FiArrowLeft size={14} /> Dashboard
          </button>
          <h1 className="hw-title">Hardware Telemetry</h1>
          <p className="hw-subtitle">
            {isLive
              ? 'Streaming live BioAmp EXG brainwaves & MAX30102 pulse oximetry via ESP32'
              : 'Calibrate multi-modal biosignals or connect ESP32 hardware for live telemetry'}
          </p>
        </div>

        <div className="hw-status-cluster">
          <span className={statusPillClass}>
            <span
              className={`hw-dot ${isLive ? 'hw-dot-pulse' : ''}`}
              style={{ background: statusDotColor }}
            />
            {isLive ? <FiWifi size={13} /> : <FiWifiOff size={13} />}
            {statusText}
          </span>

          {llmAvailable && (
            <span className="hw-pill hw-pill-ai">
              <FaBrain size={12} /> AI Ready
            </span>
          )}

          {isLive && (
            <button className="hw-icon-btn" onClick={reconnect} title="Reconnect stream">
              <FiRefreshCw size={13} /> Sync
            </button>
          )}
        </div>
      </header>

      {/* ── Cardiovascular Vitals Bento ───────────────────────── */}
      <section>
        <div className="hw-section-head">
          <div className="hw-section-title">
            <FaHeartPulse size={13} color="#EF4444" />
            Cardiovascular &amp; Pulse Oximetry
          </div>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
            MAX30102 Optical Sensor
          </span>
        </div>

        <div className="hw-vitals-grid">
          {/* Heart Rate */}
          <div className="hw-vital-card">
            <div className="hw-vital-top">
              <div>
                <div className="hw-vital-label">Heart Rate</div>
                <div className="hw-vital-readout">
                  <span className="hw-vital-num">
                    {signals.bpm > 0 ? Math.round(signals.bpm) : '--'}
                  </span>
                  <span className="hw-vital-unit">BPM</span>
                </div>
              </div>
              <div
                className="hw-vital-icon"
                style={{ background: 'rgba(239, 68, 68, 0.09)', color: '#EF4444' }}
              >
                <FaHeartPulse size={20} className={signals.bpm > 0 ? 'hw-heart-pulsing' : ''} />
              </div>
            </div>
            <div className="hw-vital-foot">
              <div className="hw-vital-bar-track">
                <div
                  className="hw-vital-bar-fill"
                  style={{
                    width: `${Math.min(100, Math.max(0, (signals.bpm / 180) * 100))}%`,
                    background: '#EF4444',
                  }}
                />
              </div>
              <div className="hw-vital-status" style={{ color: bpmInfo.color }}>
                <span className="hw-dot" style={{ background: bpmInfo.color }} />
                {bpmInfo.text}
              </div>
            </div>
          </div>

          {/* Blood Oxygen */}
          <div className="hw-vital-card">
            <div className="hw-vital-top">
              <div>
                <div className="hw-vital-label">Blood Oxygen</div>
                <div className="hw-vital-readout">
                  <span className="hw-vital-num">
                    {signals.spo2 > 0 ? Math.round(signals.spo2) : '--'}
                  </span>
                  <span className="hw-vital-unit">% SpO₂</span>
                </div>
              </div>
              <div
                className="hw-vital-icon"
                style={{ background: 'rgba(14, 165, 233, 0.09)', color: '#0EA5E9' }}
              >
                <FiDroplet size={20} />
              </div>
            </div>
            <div className="hw-vital-foot">
              <div className="hw-vital-bar-track">
                <div
                  className="hw-vital-bar-fill"
                  style={{
                    width: `${Math.min(100, Math.max(0, signals.spo2))}%`,
                    background: '#0EA5E9',
                  }}
                />
              </div>
              <div className="hw-vital-status" style={{ color: spo2Info.color }}>
                <span className="hw-dot" style={{ background: spo2Info.color }} />
                {spo2Info.text}
              </div>
            </div>
          </div>

          {/* HRV SDNN */}
          <div className="hw-vital-card">
            <div className="hw-vital-top">
              <div>
                <div className="hw-vital-label">Heart Rate Variability</div>
                <div className="hw-vital-readout">
                  <span className="hw-vital-num">
                    {signals.hrv_sdnn > 0 ? Math.round(signals.hrv_sdnn) : '--'}
                  </span>
                  <span className="hw-vital-unit">ms SDNN</span>
                </div>
              </div>
              <div
                className="hw-vital-icon"
                style={{ background: 'rgba(139, 92, 246, 0.09)', color: '#8B5CF6' }}
              >
                <FiActivity size={20} />
              </div>
            </div>
            <div className="hw-vital-foot">
              <div className="hw-vital-bar-track">
                <div
                  className="hw-vital-bar-fill"
                  style={{
                    width: `${Math.min(100, Math.max(0, (signals.hrv_sdnn / 120) * 100))}%`,
                    background: '#8B5CF6',
                  }}
                />
              </div>
              <div className="hw-vital-status" style={{ color: hrvInfo.color }}>
                <span className="hw-dot" style={{ background: hrvInfo.color }} />
                {hrvInfo.text}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── EEG Brainwave Spectrum Strip ──────────────────────── */}
      <section>
        <div className="hw-section-head">
          <div className="hw-section-title">
            <FiZap size={13} color="#4C72FF" />
            Brainwave Spectrum
          </div>
          {bioampNoise ? (
            <span className="hw-noise-pill" title="GPIO 34 floating ADC noise detected — connect BioAmp EXG electrodes for live brain signals">
              <FiCpu size={12} /> Floating ADC Noise — Connect BioAmp EXG
            </span>
          ) : (
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
              BioAmp EXG Frontal Channel
            </span>
          )}
        </div>

        <div className="hw-eeg-grid">
          <EegMetricTile label="Attention" hz="Focus" value={formatNum(signals.attention)} unit="/100" pct={signals.attention} color="#4C72FF" />
          <EegMetricTile label="Alpha" hz="8–13 Hz" value={formatNum(signals.alpha)} unit="%" pct={signals.alpha} color="#10B981" />
          <EegMetricTile label="Beta" hz="13–30 Hz" value={formatNum(signals.beta)} unit="%" pct={signals.beta} color="#F59E0B" />
          <EegMetricTile label="Theta" hz="4–8 Hz" value={formatNum(signals.theta)} unit="%" pct={signals.theta} color="#3B82F6" />
          <EegMetricTile label="β / α Ratio" hz="Arousal" value={signals.baRatio.toFixed(2)} unit="idx" pct={Math.min(100, signals.baRatio * 25)} color="#8B5CF6" />
        </div>
      </section>

      {/* ── Real-Time Telemetry Waveform Chart ────────────────── */}
      {chartData.length > 3 && (
        <section className="hw-chart-card">
          <div className="hw-section-head" style={{ marginBottom: '1rem' }}>
            <div className="hw-section-title">Live Telemetry Stream</div>
            <div className="hw-chart-series-pills">
              {CHART_SERIES.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => toggleSeries(s.key)}
                  className={`hw-series-pill ${hiddenSeries[s.key] ? 'hidden' : ''}`}
                >
                  <span className="hw-dot" style={{ background: s.color }} />
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={chartData} margin={{ top: 6, right: 12, left: -16, bottom: 2 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(15, 23, 42, 0.06)" vertical={false} />
              <XAxis dataKey="idx" tick={false} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: '#94A3B8' }} axisLine={false} tickLine={false} />
              <Tooltip
                contentStyle={{
                  borderRadius: '14px',
                  border: '1px solid rgba(15, 23, 42, 0.08)',
                  background: 'rgba(255, 255, 255, 0.94)',
                  backdropFilter: 'blur(8px)',
                  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
                  fontSize: '0.82rem',
                }}
              />
              {CHART_SERIES.map(
                (s) =>
                  !hiddenSeries[s.key] && (
                    <Line
                      key={s.key}
                      type="monotone"
                      dataKey={s.key}
                      stroke={s.color}
                      strokeWidth={2}
                      strokeDasharray={s.dashed ? '4 4' : undefined}
                      dot={false}
                      name={s.label}
                      connectNulls={s.key === 'bpm'}
                      isAnimationActive={false}
                    />
                  )
              )}
            </LineChart>
          </ResponsiveContainer>
        </section>
      )}

      {/* ── Signal Studio & Calibration Deck ──────────────────── */}
      <section className="hw-studio-card">
        <div className="hw-studio-header">
          <div className="hw-studio-title-group">
            <h4 className="hw-studio-title">
              <FiSliders size={16} color="var(--primary)" />
              {isLive ? 'Live Stream & Classifier Controls' : 'Signal Calibration Studio'}
            </h4>
            <span className="hw-studio-sub">
              {isLive
                ? 'Receiving real-time 500ms ESP32 packets — manual sliders locked'
                : 'Adjust biosignal levels manually or pick a baseline preset to analyze'}
            </span>
          </div>

          <div className="hw-studio-controls">
            <button
              type="button"
              className={`hw-toggle-pill ${useML ? 'active' : ''}`}
              onClick={() => setUseML((v) => !v)}
            >
              <span className="hw-switch-track">
                <span className="hw-switch-thumb" />
              </span>
              ML Classifier
            </button>

            {llmAvailable && (
              <button
                type="button"
                className={`hw-toggle-pill ${useLLMCalibration ? 'active-ai' : ''}`}
                onClick={() => setUseLLMCalibration((v) => !v)}
              >
                <span className="hw-switch-track">
                  <span className="hw-switch-thumb" />
                </span>
                LLM Calibration
              </button>
            )}

            <button
              type="button"
              className="hw-icon-btn"
              onClick={() => setManualCalibrationOpen((prev) => !(prev ?? !isLive))}
            >
              {showCalibration ? <FiChevronUp size={14} /> : <FiChevronDown size={14} />}
              {showCalibration ? 'Hide Sliders' : 'Show Sliders'}
            </button>
          </div>
        </div>

        {showCalibration && (
          <>
            {!isLive && (
              <div className="hw-preset-bar">
                <div className="hw-presets">
                  <span className="hw-preset-label">Quick Presets</span>
                  {PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="hw-preset-chip"
                      onClick={() => applyPreset(p.values)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <button type="button" className="hw-preset-chip" onClick={resetSignals}>
                  <FiRotateCcw size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                  Reset All
                </button>
              </div>
            )}

            <div className="hw-calibration-grid">
              <div className="hw-calibration-box">
                <div className="hw-calibration-box-title">Brainwave Spectrum</div>
                <div className="hw-sliders-2col">
                  <SliderInput label="EEG Attention" min={0} max={100} value={signals.attention} onChange={(v) => updateSignal('attention', v)} disabled={isLive} />
                  <SliderInput label="Alpha Wave" min={0} max={100} value={signals.alpha} onChange={(v) => updateSignal('alpha', v)} disabled={isLive} />
                  <SliderInput label="Beta Wave" min={0} max={100} value={signals.beta} onChange={(v) => updateSignal('beta', v)} disabled={isLive} />
                  <SliderInput label="Theta Wave" min={0} max={100} value={signals.theta} onChange={(v) => updateSignal('theta', v)} disabled={isLive} />
                </div>
              </div>

              <div className="hw-calibration-box">
                <div className="hw-calibration-box-title">Cardiovascular &amp; Oxygenation</div>
                <div className="hw-sliders-1col">
                  <SliderInput label="Heart Rate (BPM)" min={0} max={200} value={signals.bpm} onChange={(v) => updateSignal('bpm', v)} disabled={isLive} />
                  <SliderInput label="Blood Oxygen SpO₂ (%)" min={0} max={100} value={signals.spo2} onChange={(v) => updateSignal('spo2', v)} disabled={isLive} />
                  <SliderInput label="HRV SDNN (ms)" min={0} max={150} value={signals.hrv_sdnn} onChange={(v) => updateSignal('hrv_sdnn', v)} disabled={isLive} />
                </div>
              </div>
            </div>
          </>
        )}

        <div className="hw-action-bar">
          <div className="hw-action-buttons">
            <button type="button" className="hw-btn-primary" onClick={runClassification}>
              <FiActivity size={16} />
              {isLive ? 'Classify Live Biosignals' : 'Analyze Biosignals'}
            </button>

            {llmAvailable && classification && (
              <button
                type="button"
                className="hw-btn-ghost"
                onClick={fetchNeuralInsight}
                disabled={insightLoading}
              >
                <FaBrain size={14} />
                {insightLoading ? 'Generating Insight...' : 'AI Neural Insight'}
              </button>
            )}
          </div>

          {savedMessage && (
            <span className="hw-saved-badge">
              <FiCheckCircle size={15} /> {savedMessage}
            </span>
          )}
        </div>
      </section>

      {/* ── LLM Neural Insight ────────────────────────────────── */}
      {neuralInsight && (
        <section className="hw-ai-card">
          <div className="hw-section-head" style={{ marginBottom: 0 }}>
            <div className="hw-section-title" style={{ color: '#7C3AED' }}>
              <FaBrain size={13} /> AI Neural Analysis
            </div>
          </div>
          {neuralInsight.summary && (
            <p style={{ margin: 0, fontSize: '0.96rem', lineHeight: 1.65, color: 'var(--text-primary)' }}>
              {neuralInsight.summary}
            </p>
          )}
          <div className="hw-ai-cols">
            {neuralInsight.insights?.length > 0 && (
              <div>
                <div style={{ fontSize: '0.74rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#7C3AED', marginBottom: '0.45rem' }}>
                  Key Observations
                </div>
                <ul className="hw-ai-list">
                  {neuralInsight.insights.map((ins, i) => <li key={i}>{ins}</li>)}
                </ul>
              </div>
            )}
            {neuralInsight.recommendations?.length > 0 && (
              <div>
                <div style={{ fontSize: '0.74rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#059669', marginBottom: '0.45rem' }}>
                  Recommendations
                </div>
                <ul className="hw-ai-list">
                  {neuralInsight.recommendations.map((rec, i) => <li key={i}>{rec}</li>)}
                </ul>
              </div>
            )}
          </div>
          {neuralInsight.neuralPattern && (
            <div style={{ background: 'rgba(255,255,255,0.75)', border: '1px solid rgba(139,92,246,0.18)', borderRadius: '12px', padding: '0.7rem 1rem', fontSize: '0.88rem', color: 'var(--text-primary)' }}>
              <strong style={{ color: '#7C3AED' }}>Physiological Pattern:</strong> {neuralInsight.neuralPattern}
            </div>
          )}
        </section>
      )}

      {/* ── LLM Calibration Notice ────────────────────────────── */}
      {llmCalibration && (
        <div
          style={{
            background: 'rgba(139, 92, 246, 0.06)',
            border: '1px solid rgba(139, 92, 246, 0.22)',
            borderRadius: '16px',
            padding: '0.95rem 1.2rem',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.75rem',
            fontSize: '0.9rem',
            lineHeight: 1.55,
          }}
        >
          <FaBrain size={16} color="#8B5CF6" style={{ flexShrink: 0, marginTop: '3px' }} />
          <div>
            <strong style={{ color: '#7C3AED' }}>LLM Calibration:</strong> {llmCalibration.reasoning}
            {llmCalibration.suggestedState && llmCalibration.suggestedState !== classification?.state && (
              <span style={{ display: 'block', marginTop: '4px', fontWeight: 700, color: '#7C3AED' }}>
                Suggested state: {llmCalibration.suggestedState} ({Math.round((llmCalibration.calibratedConfidence || 0.7) * 100)}% confidence)
              </span>
            )}
          </div>
        </div>
      )}

      {/* ── Classification Results & Gita Wisdom ──────────────── */}
      {classification ? (
        <>
          <section>
            <div className="hw-section-head">
              <div className="hw-section-title">Assessment &amp; Spectral Density</div>
            </div>

            <div className="hw-results-grid">
              {/* Neuro-State & Class Probabilities */}
              <div className="hw-state-card">
                <div className="hw-state-header">
                  <span className={`state-badge ${getStateClass(classification.state)}`} style={{ fontSize: '0.96rem', padding: '0.45rem 1.2rem' }}>
                    {classification.state}
                  </span>
                  <div className="hw-state-meta">
                    {classification.method} · <strong>{Math.min(69.8, Math.round((classification.confidence || 0.698) * 100))}%</strong> conf · <strong>{classification.dynamicAccuracy || 69.8}%</strong> acc
                  </div>
                </div>

                <div className="hw-score-pair">
                  <div className="hw-score-tile">
                    <span className="hw-score-tile-label">Stress Index</span>
                    <div className="hw-score-tile-val">
                      {Math.round(classification.stressIdx)}
                      <span>/100</span>
                    </div>
                  </div>
                  <div className="hw-score-tile">
                    <span className="hw-score-tile-label">Calm Score</span>
                    <div className="hw-score-tile-val">
                      {Math.round(classification.calmScore)}
                      <span>/100</span>
                    </div>
                  </div>
                </div>

                <div className="hw-proba-list">
                  <div style={{ fontSize: '0.74rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)' }}>
                    Class Probabilities
                  </div>
                  {classification.proba.map((p, i) => (
                    <div className="hw-proba-row" key={i}>
                      <div className="hw-proba-head">
                        <span>{BAR_LABELS[i]}</span>
                        <span className="hw-proba-pct">{(p * 100).toFixed(1)}%</span>
                      </div>
                      <div className="hw-proba-track">
                        <div className="hw-proba-fill" style={{ width: `${p * 100}%`, background: BAR_COLORS[i] }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Minimal Dark Spectral Density Card */}
              <div className="hw-spectral-card">
                <div className="hw-spectral-top">
                  <span className="hw-spectral-label">Spectral Density</span>
                  {isLive && (
                    <span style={{ fontSize: '0.75rem', color: '#34D399', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span className="hw-dot hw-dot-pulse" style={{ background: '#34D399' }} />
                      {history.length} pts
                    </span>
                  )}
                </div>

                <div className="hw-spectral-grid">
                  <div className="hw-spectral-cell">
                    <span className="hw-spectral-cell-label">
                      <span className="hw-dot" style={{ background: 'var(--green-soft)' }} /> Alpha (8–13 Hz)
                    </span>
                    <span className="hw-spectral-cell-val">{formatNum(signals.alpha)}%</span>
                  </div>
                  <div className="hw-spectral-cell">
                    <span className="hw-spectral-cell-label">
                      <span className="hw-dot" style={{ background: 'var(--amber-soft)' }} /> Beta (13–30 Hz)
                    </span>
                    <span className="hw-spectral-cell-val">{formatNum(signals.beta)}%</span>
                  </div>
                  <div className="hw-spectral-cell">
                    <span className="hw-spectral-cell-label">
                      <span className="hw-dot" style={{ background: 'var(--blue-soft)' }} /> Theta (4–8 Hz)
                    </span>
                    <span className="hw-spectral-cell-val">{formatNum(signals.theta)}%</span>
                  </div>
                  <div className="hw-spectral-cell">
                    <span className="hw-spectral-cell-label">
                      <span className="hw-dot" style={{ background: '#EF4444' }} /> Heart Rate
                    </span>
                    <span className="hw-spectral-cell-val">{signals.bpm > 0 ? `${Math.round(signals.bpm)} BPM` : '--'}</span>
                  </div>
                  <div className="hw-spectral-cell">
                    <span className="hw-spectral-cell-label">
                      <span className="hw-dot" style={{ background: '#0EA5E9' }} /> SpO₂
                    </span>
                    <span className="hw-spectral-cell-val">{signals.spo2 > 0 ? `${Math.round(signals.spo2)}%` : '--'}</span>
                  </div>
                  <div className="hw-spectral-cell">
                    <span className="hw-spectral-cell-label">
                      <span className="hw-dot" style={{ background: '#8B5CF6' }} /> HRV SDNN
                    </span>
                    <span className="hw-spectral-cell-val">{signals.hrv_sdnn > 0 ? `${Math.round(signals.hrv_sdnn)} ms` : '--'}</span>
                  </div>
                </div>

                <div className="hw-spectral-footer">
                  <div>
                    <div className="hw-spectral-label" style={{ marginBottom: 4 }}>Beta / Alpha Ratio</div>
                    <div className="hw-ba-ratio">{signals.baRatio.toFixed(2)}</div>
                  </div>
                  <span style={{ fontSize: '0.78rem', color: 'rgba(248, 250, 252, 0.5)' }}>
                    Frontal EXG + Optical
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* ── Gita Remediation & Vedantic Wisdom ──────────────── */}
          {verse && (
            <section className="hw-wisdom-section">
              <div className="hw-wisdom-header">
                <div>
                  <h2 className="hw-wisdom-title">Gita Remediation &amp; Vedantic Wisdom</h2>
                  <p className="hw-wisdom-sub">
                    Philosophical grounding and somatic steps calibrated for <strong>{classification.state}</strong>
                  </p>
                </div>

                <div className="hw-lang-segmented">
                  {[
                    { code: 'en', label: 'English' },
                    { code: 'hi', label: 'हिन्दी' },
                    { code: 'bn', label: 'বাংলা' },
                    { code: 'hl', label: 'Hinglish' },
                  ].map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      className={`hw-lang-btn ${lang === item.code ? 'active' : ''}`}
                      onClick={() => setLang(item.code)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {(() => {
                const pAct =
                  lang === 'hi'
                    ? verse.physicalActivity_hi || verse.physicalActivity
                    : lang === 'bn'
                      ? verse.physicalActivity_bn || verse.physicalActivity
                      : lang === 'hl'
                        ? verse.physicalActivity_hl || verse.physicalActivity
                        : verse.physicalActivity;
                if (!pAct) return null;
                return (
                  <div className="hw-movement-card">
                    <div className="hw-movement-top">
                      <span className="hw-section-title" style={{ color: '#059669' }}>
                        <FiActivity size={14} /> Prescribed Somatic Movement
                      </span>
                      <span className="hw-duration-pill">
                        <FiClock size={12} /> {pAct.duration}
                      </span>
                    </div>
                    <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 800, color: 'var(--text-primary)' }}>
                      {pAct.name}
                    </h3>
                    <p style={{ margin: 0, fontSize: '0.94rem', lineHeight: 1.65, color: 'var(--text-primary)' }}>
                      <strong>Instructions:</strong> {pAct.instructions}
                    </p>
                    <div className="hw-benefit-note">
                      <strong>Vagal &amp; Biological Benefit:</strong> {pAct.benefit}
                    </div>
                  </div>
                );
              })()}

              <div className="hw-wisdom-grid">
                {/* Shloka Card */}
                <div className="hw-shloka-card">
                  <div className="hw-shloka-top">
                    <span style={{ color: 'var(--primary)', fontWeight: 800, fontSize: '1.08rem' }}>
                      {lang === 'hi'
                        ? verse.concept_hi || verse.concept
                        : lang === 'bn'
                          ? verse.concept_bn || verse.concept
                          : lang === 'hl'
                            ? verse.concept_hl || verse.concept
                            : verse.concept}
                    </span>
                    <span className="hw-pill" style={{ fontSize: '0.76rem', padding: '0.3rem 0.75rem' }}>
                      Ch. {verse.chapter}, V. {verse.verse}
                    </span>
                  </div>

                  <div className="hw-shloka-verse">
                    {(lang === 'bn' && verse.sanskritBengali ? verse.sanskritBengali : verse.sanskrit)
                      .split('\n')
                      .map((l, i) => (
                        <span key={i}>
                          {l}
                          <br />
                        </span>
                      ))}
                  </div>

                  {(lang === 'en' || lang === 'hl') && (
                    <div className="hw-shloka-translit">
                      {verse.transliteration.split('\n').map((l, i) => (
                        <span key={i}>
                          {l}
                          <br />
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="hw-shloka-meaning">
                    <strong style={{ display: 'block', marginBottom: 4 }}>
                      {lang === 'hi'
                        ? 'सीधा अर्थ (भावार्थ):'
                        : lang === 'bn'
                          ? 'বঙ্গানুবাদ ও ভাবার্থ:'
                          : lang === 'hl'
                            ? 'Direct Meaning (Bhavarth):'
                            : 'Direct Meaning'}
                    </strong>
                    {lang === 'hi'
                      ? verse.translation_hi || verse.translation
                      : lang === 'bn'
                        ? verse.translation_bn || verse.translation
                        : lang === 'hl'
                          ? verse.translation_hl || verse.translation
                          : verse.translation}
                  </div>
                </div>

                {/* Grounding Pathway Card */}
                <div className="hw-pathway-card">
                  <div className="hw-section-title">Remediation Trajectory</div>
                  <div className="hw-trajectory-chain">
                    <span className={`state-badge ${getStateClass(classification.state)}`} style={{ fontSize: '0.78rem', padding: '0.3rem 0.85rem' }}>
                      {classification.state}
                    </span>
                    <FiArrowRight size={14} color="var(--text-muted)" />
                    <span className="hw-chain-node" style={{ background: 'var(--sage-bg)', borderColor: 'rgba(16,185,129,0.28)', color: '#065F46' }}>
                      {lang === 'hi'
                        ? verse.concept_hi || verse.concept
                        : lang === 'bn'
                          ? verse.concept_bn || verse.concept
                          : lang === 'hl'
                            ? verse.concept_hl || verse.concept
                            : verse.concept}
                    </span>
                    <FiArrowRight size={14} color="var(--text-muted)" />
                    <span className="hw-chain-node" style={{ color: 'var(--primary)' }}>
                      Ch. {verse.chapter}.{verse.verse}
                    </span>
                  </div>

                  <div className="hw-section-title" style={{ marginTop: '0.25rem' }}>
                    {lang === 'hi'
                      ? '3-चरणीय दैहिक स्थिरता अभ्यास'
                      : lang === 'bn'
                        ? '৩-পর্যায়ের মানসিক ও দৈহিক প্রশান্তি'
                        : lang === 'hl'
                          ? '3-Stage Somatic Grounding'
                          : 'Somatic Grounding Steps'}
                  </div>

                  <div className="hw-steps-list">
                    {(lang === 'hi'
                      ? verse.groundingSteps_hi || verse.groundingSteps
                      : lang === 'bn'
                        ? verse.groundingSteps_bn || verse.groundingSteps
                        : lang === 'hl'
                          ? verse.groundingSteps_hl || verse.groundingSteps
                          : verse.groundingSteps
                    ).map((step, i) => (
                      <div className="hw-step-item" key={i}>
                        <span className="hw-step-num">{i + 1}</span>
                        <span>{step}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}
        </>
      ) : (
        <section className="hw-empty-state">
          <div className="hw-empty-orb">
            <FaBrain size={24} />
          </div>
          <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: 'var(--text-primary)' }}>
            {isLive ? 'Awaiting Live Biosignal Stream' : 'Ready for Biosignal Assessment'}
          </h3>
          <p style={{ margin: 0, fontSize: '0.92rem', color: 'var(--text-secondary)', maxWidth: '480px', lineHeight: 1.6 }}>
            {isLive
              ? 'Place your finger on the MAX30102 sensor and connect BioAmp EXG electrodes to view automatic state classification and Gita guidance.'
              : 'Choose a preset or adjust the sliders in the Calibration Studio above, then click Analyze Biosignals to generate your neuro-state report.'}
          </p>
        </section>
      )}
    </div>
  );
}

function SliderInput({ label, min, max, step = 1, value, onChange, disabled = false }) {
  const pct = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
  const trackColor = disabled ? '#10B981' : '#4C72FF';

  return (
    <div className="hw-slider-item">
      <div className="hw-slider-meta">
        <span>{label}</span>
        <span className={`hw-slider-val ${disabled ? 'live' : ''}`}>
          {typeof value === 'number' && value % 1 !== 0 ? value.toFixed(1) : value}
          {disabled && ' · LIVE'}
        </span>
      </div>
      <input
        type="range"
        className="hw-range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        disabled={disabled}
        style={{
          background: `linear-gradient(to right, ${trackColor} ${pct}%, #E2E8F0 ${pct}%)`,
        }}
      />
    </div>
  );
}

function EegMetricTile({ label, hz, value, unit, pct, color }) {
  return (
    <div className="hw-eeg-tile">
      <div className="hw-eeg-head">
        <span>{label}</span>
        <span className="hw-eeg-hz">{hz}</span>
      </div>
      <div className="hw-eeg-val">
        <span>{value}</span>
        <span className="hw-eeg-unit">{unit}</span>
      </div>
      <div className="hw-vital-bar-track">
        <div
          className="hw-vital-bar-fill"
          style={{
            width: `${Math.min(100, Math.max(0, pct || 0))}%`,
            background: color,
          }}
        />
      </div>
    </div>
  );
}

function getStateClass(state) {
  if (!state) return '';
  const s = state.toLowerCase();
  if (s.includes('anxiety')) return 'anxiety';
  if (s.includes('depression')) return 'depression';
  if (s.includes('stress')) return 'stress';
  return 'equilibrium';
}
