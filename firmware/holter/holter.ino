/*
 * Connected Holter ECG - firmware for The Things Uno (ATmega32u4 + RN2483).
 *
 * - Samples the ECG on A0 at 360 Hz (Timer1 interrupt), driven by PicoECG-Sim.
 * - Streams raw samples to the Raspberry Pi over USB (text lines).
 * - Detects R peaks (simplified Pan-Tompkins) and computes the heart rate.
 * - Raises high/low heart-rate alarms against thresholds stored in EEPROM.
 * - Sends heart-rate summaries over LoRaWAN (TTN) and receives new thresholds
 *   by downlink. The RN2483 is driven with raw commands, without blocking, so
 *   sampling never stops while a LoRa frame is in flight.
 *
 * Serial and LoRa formats: ../../docs/PROTOCOLS.md
 */
#include <EEPROM.h>
#include "secrets.h"  // APP_EUI, APP_KEY (copy secrets.example.h)

#define piSerial Serial     // USB CDC to the Raspberry Pi
#define loraSerial Serial1  // RN2483 LoRaWAN modem, 57600 baud

// ------------------------------------------------------------ configuration
const uint8_t ECG_PIN = A0;
const uint16_t FS = 360;  // Hz, same rate as PicoECG-Sim
const uint8_t BATCH = 9;  // samples per "E" line (25 ms)

const uint32_t UPLINK_PERIOD_MS = 60000UL;  // periodic summary
const uint32_t EVENT_MIN_GAP_MS = 15000UL;  // min gap for alarm/forced uplinks
const uint32_t JOIN_RETRY_MS = 30000UL;
const uint8_t PORT_UP = 1;
const uint8_t PORT_DOWN = 2;

const uint8_t DEFAULT_LOW = 50;
const uint8_t DEFAULT_HIGH = 120;
const uint8_t TH_MIN = 20, TH_MAX = 250;
const uint8_t HYSTERESIS = 3;  // bpm
const uint8_t EEPROM_MAGIC = 0xEC;

const uint8_t F_ALARM_HIGH = 0x01;
const uint8_t F_ALARM_LOW = 0x02;
const uint8_t F_SIGNAL_LOST = 0x04;
const uint8_t F_EVENT = 0x08;

// ------------------------------------------------- sampling (ISR -> loop)
const uint8_t RB_SIZE = 64;  // power of two
volatile uint16_t rb[RB_SIZE];
volatile uint8_t rbHead = 0;
volatile uint16_t rbOverflow = 0;
uint8_t rbTail = 0;

ISR(TIMER1_COMPA_vect) {
  uint16_t v = analogRead(ECG_PIN);  // ~112 us, period is 2.78 ms
  uint8_t next = (rbHead + 1) & (RB_SIZE - 1);
  if (next == rbTail) {
    rbOverflow++;
    return;
  }
  rb[rbHead] = v;
  rbHead = next;
}

void setupSamplingTimer() {
  noInterrupts();
  TCCR1A = 0;
  TCCR1B = 0;
  TCNT1 = 0;
  OCR1A = (F_CPU / 8 / FS) - 1;           // 5554 -> 360.04 Hz
  TCCR1B |= (1 << WGM12) | (1 << CS11);  // CTC, prescaler 8
  TIMSK1 |= (1 << OCIE1A);
  interrupts();
}

bool popSample(uint16_t &v) {
  if (rbTail == rbHead) return false;
  v = rb[rbTail];
  rbTail = (rbTail + 1) & (RB_SIZE - 1);
  return true;
}

// --------------------------------------------------------- beat detection
const uint8_t MWI_LEN = 54;           // 150 ms moving-window integration
const uint16_t REFRACTORY = FS / 5;   // 200 ms
const uint16_t LEARN = 2 * FS;        // 2 s learning phase
const uint16_t LOST = 3 * FS;         // no beat for 3 s -> signal lost
const int32_t MIN_THR = 300;          // above ADC noise on a flat line
const uint8_t RR_AVG = 8;

int16_t hist[5];
uint32_t mwiBuf[MWI_LEN];
uint32_t mwiSum = 0;
uint8_t mwiIdx = 0;
uint32_t sampleNo = 0;
int32_t spk = 0, npk = 0, thr = MIN_THR;
bool inPeak = false;
int32_t peakVal = 0;
uint32_t peakIdx = 0, lastBeatIdx = 0;
bool haveLastBeat = false;
uint16_t rrBuf[RR_AVG];
uint8_t rrCount = 0, rrIdx = 0;
uint8_t bpm = 0;
bool noBeat = true;

uint16_t winMin = 1023, winMax = 0, winCount = 0;
bool flat = false;

// per-uplink statistics
uint8_t statMin = 255, statMax = 0;
uint32_t statSum = 0;
uint16_t statN = 0;

void resetStats() {
  statMin = 255;
  statMax = 0;
  statSum = 0;
  statN = 0;
}

void onBeat(uint32_t idx) {
  if (haveLastBeat) {
    uint32_t rr = idx - lastBeatIdx;
    if (rr >= FS / 4 && rr <= 3UL * FS) {  // 20..240 bpm
      rrBuf[rrIdx] = rr;
      rrIdx = (rrIdx + 1) % RR_AVG;
      if (rrCount < RR_AVG) rrCount++;
      uint32_t sum = 0;
      for (uint8_t i = 0; i < rrCount; i++) sum += rrBuf[i];
      uint32_t b = (60UL * FS * rrCount + sum / 2) / sum;
      bpm = b > 255 ? 255 : b;
      noBeat = false;

      piSerial.print(F("B,"));
      piSerial.print(bpm);
      piSerial.print(',');
      piSerial.println((rr * 1000UL) / FS);

      if (rrCount >= 3) {
        if (bpm < statMin) statMin = bpm;
        if (bpm > statMax) statMax = bpm;
        statSum += bpm;
        statN++;
      }
    }
  }
  lastBeatIdx = idx;
  haveLastBeat = true;
}

void processSample(uint16_t x) {
  sampleNo++;

  // flat-line detector over 1 s windows (simulator stopped / unplugged)
  if (x < winMin) winMin = x;
  if (x > winMax) winMax = x;
  if (++winCount >= FS) {
    flat = (winMax - winMin) < 8;
    winMin = 1023;
    winMax = 0;
    winCount = 0;
  }

  // 5-point derivative, squaring, moving-window integration
  for (uint8_t i = 4; i > 0; i--) hist[i] = hist[i - 1];
  hist[0] = x;
  int32_t d = 2L * hist[0] + hist[1] - hist[3] - 2L * hist[4];
  uint32_t sq = (uint32_t)(d * d) >> 2;
  mwiSum = mwiSum + sq - mwiBuf[mwiIdx];
  mwiBuf[mwiIdx] = sq;
  mwiIdx = (mwiIdx + 1) % MWI_LEN;
  int32_t m = mwiSum / MWI_LEN;

  if (sampleNo <= LEARN) {  // learn signal and noise levels
    if (m > spk) spk = m;
    npk += (m - npk) / 64;
    thr = max(MIN_THR, npk + (spk - npk) / 4);
    return;
  }

  if (!inPeak) {
    if (m > thr && (!haveLastBeat || sampleNo - lastBeatIdx > REFRACTORY)) {
      inPeak = true;
      peakVal = m;
      peakIdx = sampleNo;
    } else {
      npk += (m - npk) / 128;
    }
  } else {
    if (m > peakVal) {
      peakVal = m;
      peakIdx = sampleNo;
    }
    if (m < thr / 2 || sampleNo - peakIdx > FS / 4) {
      inPeak = false;
      spk += (peakVal - spk) / 8;
      onBeat(peakIdx);
    }
  }

  // no beat for too long: report signal lost and lower the threshold
  uint32_t since = sampleNo - (haveLastBeat ? lastBeatIdx : LEARN);
  if (since > LOST) {
    noBeat = true;
    bpm = 0;
    rrCount = 0;
    if (since % FS == 0) spk = npk + (spk - npk) * 3 / 4;
  }
  thr = max(MIN_THR, npk + (spk - npk) / 4);
}

// ------------------------------------------------------ thresholds/alarms
uint8_t thLow = DEFAULT_LOW, thHigh = DEFAULT_HIGH;
bool alarmHigh = false, alarmLow = false;
uint8_t flags = 0, lastFlags = 0;
bool eventPending = false, forceUplink = false;

void loadThresholds() {
  if (EEPROM.read(0) == EEPROM_MAGIC) {
    uint8_t lo = EEPROM.read(1), hi = EEPROM.read(2);
    if (lo >= TH_MIN && hi <= TH_MAX && lo < hi) {
      thLow = lo;
      thHigh = hi;
    }
  }
}

bool applyThresholds(uint8_t lo, uint8_t hi, const __FlashStringHelper *src) {
  if (lo < TH_MIN || hi > TH_MAX || lo >= hi) {
    piSerial.print(F("I,rejected thresholds "));
    piSerial.print(lo);
    piSerial.print('/');
    piSerial.println(hi);
    return false;
  }
  thLow = lo;
  thHigh = hi;
  EEPROM.update(0, EEPROM_MAGIC);
  EEPROM.update(1, lo);
  EEPROM.update(2, hi);
  piSerial.print(F("C,"));
  piSerial.print(lo);
  piSerial.print(',');
  piSerial.print(hi);
  piSerial.print(',');
  piSerial.println(src);
  eventPending = true;  // echo the new thresholds in the next uplink
  return true;
}

void updateAlarms() {
  bool lost = flat || noBeat;
  if (lost) {
    alarmHigh = alarmLow = false;
  } else {
    if (alarmHigh) {
      if (bpm + HYSTERESIS <= thHigh) alarmHigh = false;
    } else if (bpm > thHigh) {
      alarmHigh = true;
    }
    if (alarmLow) {
      if (bpm >= thLow + HYSTERESIS) alarmLow = false;
    } else if (bpm < thLow) {
      alarmLow = true;
    }
  }
  flags = (alarmHigh ? F_ALARM_HIGH : 0) | (alarmLow ? F_ALARM_LOW : 0) |
          (lost ? F_SIGNAL_LOST : 0);
  if (flags != lastFlags) {
    eventPending = true;
    lastFlags = flags;
  }
}

// ------------------------------------------------------ RN2483 (no blocking)
enum ModemState : uint8_t { M_START, M_AUTOBAUD, M_CMD, M_JOIN_ACCEPT, M_IDLE, M_TX_OK, M_TX_DONE, M_BACKOFF };
ModemState mState = M_START;
uint8_t cfgStep = 0;
uint32_t mDeadline = 0;
bool joined = false;
char devEui[17] = "";
char mline[64];
uint8_t mlen = 0;
char cmd[80];
uint32_t lastUplinkMs = 0;

const uint8_t STEP_RESET = 0, STEP_HWEUI = 1, STEP_CH_FIRST = 9;
const uint8_t STEP_JOIN = STEP_CH_FIRST + 5 * 4;  // channels 3..7, 4 cmds each

bool modemLine() {
  while (loraSerial.available()) {
    char c = loraSerial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      mline[mlen] = '\0';
      mlen = 0;
      return true;
    }
    if (mlen < sizeof(mline) - 1) mline[mlen++] = c;
  }
  return false;
}

void piLora(const __FlashStringHelper *ev, const char *info = nullptr) {
  piSerial.print(F("L,"));
  piSerial.print(ev);
  if (info) {
    piSerial.print(',');
    piSerial.print(info);
  }
  piSerial.println();
}

void modemSend(uint32_t timeoutMs) {
  loraSerial.print(cmd);
  loraSerial.print(F("\r\n"));
  mDeadline = millis() + timeoutMs;
}

void cat(const __FlashStringHelper *s) { strcat_P(cmd, (const char *)s); }
void catNum(uint32_t n) { ultoa(n, cmd + strlen(cmd), 10); }

// Builds the configuration command for one step (TTN EU868 settings).
void buildConfigCmd(uint8_t step) {
  cmd[0] = '\0';
  switch (step) {
    case STEP_RESET: cat(F("sys reset")); break;
    case STEP_HWEUI: cat(F("sys get hweui")); break;
    case 2: cat(F("mac reset 868")); break;
    case 3: cat(F("mac set deveui ")); strcat(cmd, devEui); break;
    case 4: cat(F("mac set appeui " APP_EUI)); break;
    case 5: cat(F("mac set appkey " APP_KEY)); break;
    case 6: cat(F("mac set rx2 3 869525000")); break;
    case 7: cat(F("mac set adr on")); break;
    case 8: cat(F("mac set dr 5")); break;
    case STEP_JOIN: cat(F("mac join otaa")); break;
    default: {
      uint8_t k = step - STEP_CH_FIRST, ch = 3 + k / 4;
      switch (k % 4) {
        case 0: cat(F("mac set ch freq ")); catNum(ch); cat(F(" ")); catNum(867100000UL + (ch - 3) * 200000UL); break;
        case 1: cat(F("mac set ch drrange ")); catNum(ch); cat(F(" 0 5")); break;
        case 2: cat(F("mac set ch dcycle ")); catNum(ch); cat(F(" 799")); break;
        case 3: cat(F("mac set ch status ")); catNum(ch); cat(F(" on")); break;
      }
    }
  }
}

void modemBackoff(uint32_t ms) {
  joined = false;
  mState = M_BACKOFF;
  mDeadline = millis() + ms;
}

void modemConfigNext() {
  buildConfigCmd(cfgStep);
  modemSend(cfgStep == STEP_RESET ? 3000 : 2000);
  mState = M_CMD;
}

void modemFail(const char *why) {
  char info[40];
  snprintf(info, sizeof(info), "%u:%s", cfgStep, why);
  piLora(F("ERR"), info);
  modemBackoff(JOIN_RETRY_MS);
}

bool isHex(char c) { return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'F') || (c >= 'a' && c <= 'f'); }
uint8_t hexVal(char c) { return c <= '9' ? c - '0' : (c | 0x20) - 'a' + 10; }

void handleDownlink(char *line) {  // "mac_rx <port> <hex>"
  char *p = line + 7;
  uint8_t port = atoi(p);
  char *hex = strchr(p, ' ');
  piLora(F("RX"), p);
  if (!hex || port != PORT_DOWN) return;
  hex++;
  if (strlen(hex) < 4 || !isHex(hex[0]) || !isHex(hex[1]) || !isHex(hex[2]) || !isHex(hex[3])) return;
  uint8_t lo = hexVal(hex[0]) << 4 | hexVal(hex[1]);
  uint8_t hi = hexVal(hex[2]) << 4 | hexVal(hex[3]);
  applyThresholds(lo, hi, F("LORA"));
}

void modemTx(const uint8_t *data, uint8_t len) {
  static const char HEX_CHARS[] = "0123456789ABCDEF";
  cmd[0] = '\0';
  cat(F("mac tx uncnf "));
  catNum(PORT_UP);
  cat(F(" "));
  char *p = cmd + strlen(cmd);
  for (uint8_t i = 0; i < len; i++) {
    *p++ = HEX_CHARS[data[i] >> 4];
    *p++ = HEX_CHARS[data[i] & 0x0F];
  }
  *p = '\0';
  modemSend(3000);
  mState = M_TX_OK;
  piLora(F("TX"), cmd + 15);
}

void modemTask() {
  uint32_t now = millis();
  bool got = modemLine();
  bool timeout = (int32_t)(now - mDeadline) >= 0;

  switch (mState) {
    case M_START:  // wake the module and sync its baud rate
      loraSerial.write((uint8_t)0x00);
      loraSerial.write((uint8_t)0x55);
      loraSerial.print(F("\r\n"));
      mDeadline = now + 300;
      mState = M_AUTOBAUD;
      piLora(F("JOINING"));
      break;

    case M_AUTOBAUD:
      if (timeout) {
        while (loraSerial.available()) loraSerial.read();
        mlen = 0;
        cfgStep = STEP_RESET;
        modemConfigNext();
      }
      break;

    case M_CMD:
      if (got) {
        if (cfgStep == STEP_RESET) {
          // version banner, e.g. "RN2483 1.0.4 ..."
        } else if (cfgStep == STEP_HWEUI) {
          if (strlen(mline) != 16) { modemFail(mline); break; }
          strcpy(devEui, mline);
          piSerial.print(F("I,deveui="));
          piSerial.println(devEui);
        } else if (strcmp(mline, "ok") != 0) {
          modemFail(mline);
          break;
        }
        if (cfgStep == STEP_JOIN) {
          mState = M_JOIN_ACCEPT;
          mDeadline = now + 20000;
        } else {
          cfgStep++;
          modemConfigNext();
        }
      } else if (timeout) {
        if (cfgStep == STEP_RESET) {  // some modules stay silent: go on
          cfgStep++;
          modemConfigNext();
        } else {
          modemFail("timeout");
        }
      }
      break;

    case M_JOIN_ACCEPT:
      if (got) {
        if (strcmp(mline, "accepted") == 0) {
          joined = true;
          mState = M_IDLE;
          lastUplinkMs = now - UPLINK_PERIOD_MS + 5000;  // first uplink in 5 s
          piLora(F("JOINED"));
        } else {
          piLora(F("JOIN_FAIL"), mline);
          modemBackoff(JOIN_RETRY_MS);
        }
      } else if (timeout) {
        piLora(F("JOIN_FAIL"), "timeout");
        modemBackoff(JOIN_RETRY_MS);
      }
      break;

    case M_TX_OK:
      if (got) {
        if (strcmp(mline, "ok") == 0) {
          mState = M_TX_DONE;
          mDeadline = now + 20000;
        } else if (strcmp(mline, "not_joined") == 0 || strncmp(mline, "frame_counter_err", 17) == 0) {
          piLora(F("REJOIN"), mline);
          modemBackoff(1000);
        } else {  // busy, no_free_ch (duty cycle), invalid_param...
          piLora(F("TX_FAIL"), mline);
          eventPending = true;
          mState = M_IDLE;
        }
      } else if (timeout) {
        piLora(F("TX_FAIL"), "timeout");
        mState = M_IDLE;
      }
      break;

    case M_TX_DONE:
      if (got) {
        if (strncmp(mline, "mac_rx ", 7) == 0) {
          handleDownlink(mline);
          piLora(F("TX_OK"));
        } else if (strcmp(mline, "mac_tx_ok") == 0) {
          piLora(F("TX_OK"));
        } else {
          piLora(F("TX_FAIL"), mline);
        }
        mState = M_IDLE;
      } else if (timeout) {
        piLora(F("TX_FAIL"), "timeout");
        mState = M_IDLE;
      }
      break;

    case M_BACKOFF:
      if (timeout) mState = M_START;
      break;

    case M_IDLE:
      break;
  }
}

void uplinkTask() {
  if (!joined || mState != M_IDLE) return;
  uint32_t now = millis();
  uint32_t elapsed = now - lastUplinkMs;
  bool periodic = elapsed >= UPLINK_PERIOD_MS;
  bool event = (eventPending || forceUplink) && elapsed >= EVENT_MIN_GAP_MS;
  if (!periodic && !event) return;

  uint8_t avg = statN ? (statSum + statN / 2) / statN : bpm;
  uint8_t payload[6] = {
    avg,
    statN ? statMin : bpm,
    statN ? statMax : bpm,
    (uint8_t)(flags | (event ? F_EVENT : 0)),
    thLow,
    thHigh,
  };
  lastUplinkMs = now;
  eventPending = forceUplink = false;
  resetStats();
  modemTx(payload, sizeof(payload));
}

// ------------------------------------------------------- Raspberry Pi link
char pline[24];
uint8_t plen = 0;
uint8_t seq = 0;
uint16_t batch[BATCH];
uint8_t batchN = 0;

void printBatch() {
  char line[8 + BATCH * 5];
  char *p = line;
  *p++ = 'E';
  *p++ = ',';
  utoa(seq++, p, 10);
  p += strlen(p);
  for (uint8_t i = 0; i < BATCH; i++) {
    *p++ = ',';
    utoa(batch[i], p, 10);
    p += strlen(p);
  }
  *p++ = '\n';
  piSerial.write((const uint8_t *)line, p - line);
  batchN = 0;
}

void printStatus() {
  piSerial.print(F("S,"));
  piSerial.print(bpm);
  piSerial.print(',');
  piSerial.print(flags);
  piSerial.print(',');
  piSerial.print(thLow);
  piSerial.print(',');
  piSerial.print(thHigh);
  piSerial.print(',');
  piSerial.print(joined ? 1 : 0);
  piSerial.print(',');
  noInterrupts();
  uint16_t ov = rbOverflow;
  interrupts();
  piSerial.println(ov);
}

void piCommand(char *line) {
  if (line[0] == 'T' && line[1] == ',') {  // T,<low>,<high>
    char *comma = strchr(line + 2, ',');
    if (comma) applyThresholds(atoi(line + 2), atoi(comma + 1), F("LOCAL"));
  } else if (line[0] == 'U') {  // force an uplink as soon as allowed
    forceUplink = true;
  } else if (line[0] == '?') {
    piSerial.print(F("I,deveui="));
    piSerial.print(devEui);
    piSerial.print(F(",fs="));
    piSerial.print(FS);
    piSerial.print(F(",period_s="));
    piSerial.println(UPLINK_PERIOD_MS / 1000);
  }
}

void piTask() {
  while (piSerial.available()) {
    char c = piSerial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      pline[plen] = '\0';
      plen = 0;
      piCommand(pline);
    } else if (plen < sizeof(pline) - 1) {
      pline[plen++] = c;
    }
  }
}

// ------------------------------------------------------------------ main
uint32_t lastTick = 0;

void setup() {
  piSerial.begin(115200);  // the rate is ignored by USB CDC
  loraSerial.begin(57600);
  loadThresholds();
  uint16_t x0 = analogRead(ECG_PIN);
  for (uint8_t i = 0; i < 5; i++) hist[i] = x0;
  setupSamplingTimer();
}

void loop() {
  uint16_t v;
  while (popSample(v)) {
    processSample(v);
    batch[batchN++] = v;
    if (batchN == BATCH) printBatch();
  }

  uint32_t now = millis();
  if (now - lastTick >= 1000) {
    lastTick = now;
    updateAlarms();
    printStatus();
  }

  modemTask();
  piTask();
  uplinkTask();
}
