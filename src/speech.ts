import type { Lang } from './engine'

const locales: Record<Lang,string> = { en:'en-IN', hi:'hi-IN', kn:'kn-IN' }
type SpeechCallbacks = {
  onPartial: (text:string) => void
  onResult: (text:string, confidence:number) => void
  onError: (message:string) => void
  onEnd: () => void
  onProvider?: (provider:'browser'|'server') => void
}
type RecognitionEvent = {
  resultIndex:number
  results: ArrayLike<{isFinal:boolean; 0:{transcript:string; confidence:number}}>
}
type Recognition = {
  lang:string; interimResults:boolean; continuous:boolean; maxAlternatives:number
  onresult: ((event:RecognitionEvent)=>void)|null
  onerror: ((event:{error:string})=>void)|null
  onend: (()=>void)|null
  start:()=>void; stop:()=>void; abort:()=>void
}
type SpeechWindow = Window & {
  SpeechRecognition?:new()=>Recognition
  webkitSpeechRecognition?:new()=>Recognition
}
function nativeRecognizer() {
  const w = window as SpeechWindow
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}
const messages = {
  en: {
    denied:'Microphone access is off. Allow it in your browser settings or type this part.',
    silent:'No speech was heard. Tap the microphone and repeat just the missing detail.',
    network:'Speech recognition is unavailable. Your draft is kept here. Retry or type this part.',
    unsupported:'Voice input is unavailable in this browser. Type this part or open in a supported browser.',
    recording:'Recording for transcription. Tap the microphone to finish.',
    working:'Transcribing your recording…',
  },
  hi: {
    denied:'माइक्रोफ़ोन की अनुमति नहीं है। ब्राउज़र सेटिंग में अनुमति दें या यह हिस्सा लिखें।',
    silent:'आवाज़ सुनाई नहीं दी। माइक्रोफ़ोन दबाकर सिर्फ़ छूटी हुई बात दोहराइए।',
    network:'अभी आवाज़ पहचान उपलब्ध नहीं है। ड्राफ्ट यहीं है। फिर कोशिश करें या लिखें।',
    unsupported:'इस ब्राउज़र में आवाज़ पहचान उपलब्ध नहीं है। यह हिस्सा लिखें।',
    recording:'आवाज़ रिकॉर्ड हो रही है। समाप्त करने के लिए माइक्रोफ़ोन दबाएँ।',
    working:'आपकी आवाज़ को शब्दों में बदला जा रहा है…',
  },
  kn: {
    denied:'ಮೈಕ್ರೊಫೋನ್ ಅನುಮತಿ ಇಲ್ಲ. ಬ್ರೌಸರ್ ಸೆಟ್ಟಿಂಗ್‌ನಲ್ಲಿ ಅನುಮತಿಸಿ ಅಥವಾ ಈ ಭಾಗವನ್ನು ಬರೆಯಿರಿ.',
    silent:'ಮಾತು ಕೇಳಿಸಲಿಲ್ಲ. ಮೈಕ್ರೊಫೋನ್ ಒತ್ತಿ ಬಿಟ್ಟ ವಿವರವನ್ನು ಮತ್ತೆ ಹೇಳಿ.',
    network:'ಮಾತು ಗುರುತಿಸುವ ಸೇವೆ ಈಗ ಲಭ್ಯವಿಲ್ಲ. ಕರಡು ಇಲ್ಲಿಯೇ ಉಳಿದಿದೆ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಬರೆಯಿರಿ.',
    unsupported:'ಈ ಬ್ರೌಸರ್‌ನಲ್ಲಿ ಧ್ವನಿ ಇನ್‌ಪುಟ್ ಲಭ್ಯವಿಲ್ಲ. ಈ ಭಾಗವನ್ನು ಬರೆಯಿರಿ.',
    recording:'ಧ್ವನಿ ದಾಖಲಾಗುತ್ತಿದೆ. ಮುಗಿದಾಗ ಮೈಕ್ರೊಫೋನ್ ಒತ್ತಿ.',
    working:'ನಿಮ್ಮ ಧ್ವನಿಯನ್ನು ಪಠ್ಯಕ್ಕೆ ಪರಿವರ್ತಿಸಲಾಗುತ್ತಿದೆ…',
  },
}
const env = (import.meta as ImportMeta & { env?: Record<string,string> }).env ?? {}
const endpoint = env.VITE_SPEECH_ENDPOINT || '/api/transcribe'
const failedNative = new Set<Lang>()
const canRecord = () => !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
export function speechAvailable(): boolean { return !!nativeRecognizer() || canRecord() }

export function stopSpeaking(): void { window.speechSynthesis?.cancel() }
export function speak(text: string, lang: Lang, onEnd?:()=>void): boolean {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance || !text.trim()) { onEnd?.(); return false }
  stopSpeaking()
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = locales[lang]
  const voices = window.speechSynthesis.getVoices()
  const voice = voices.find(v => v.lang.toLowerCase() === locales[lang].toLowerCase())
    ?? voices.find(v => v.lang.toLowerCase().startsWith(lang))
  if (voice) utterance.voice = voice
  utterance.rate = 0.95
  utterance.onend = () => onEnd?.()
  utterance.onerror = () => onEnd?.()
  window.speechSynthesis.speak(utterance)
  return true
}
function record(lang:Lang, cb:SpeechCallbacks):()=>void {
  const msg = messages[lang]
  let recorder:MediaRecorder|undefined
  let finished = false
  let stopping = false
  let limit:ReturnType<typeof setTimeout>|undefined
  let stream:MediaStream|undefined
  function release() { stream?.getTracks().forEach(t => t.stop()); clearTimeout(limit) }
  function end(message?:string) {
    if (finished) return
    finished = true
    release()
    if (message) cb.onError(message)
    cb.onEnd()
  }
  function stop() {
    stopping = true
    if (recorder?.state === 'recording') recorder.stop()
    else if (!recorder) end()
  }
  async function run() {
    if (!canRecord() || new URL(endpoint,location.href).origin !== location.origin) { end(msg.unsupported); return }
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}})
      if (stopping || finished) { release(); return }
      const mimeType = ['audio/webm;codecs=opus','audio/mp4','audio/webm'].find(t => MediaRecorder.isTypeSupported(t))
      recorder = new MediaRecorder(stream, mimeType ? {mimeType} : undefined)
      const chunks:Blob[] = []
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      recorder.onerror = () => end(msg.network)
      recorder.onstop = async () => {
        release()
        if (finished) return
        if (!chunks.length) { end(msg.silent); return }
        const type = recorder!.mimeType
        const body = new FormData()
        body.append('file',new Blob(chunks,{type}),'utterance.' + (type.includes('mp4')?'m4a':'webm'))
        body.append('language',lang)
        cb.onPartial(msg.working)
        const request = new AbortController()
        const timeout = setTimeout(()=>request.abort(),20000)
        try {
          const res = await fetch(endpoint,{method:'POST',body,signal:request.signal})
          if (!res.ok) throw new Error('transcription unavailable')
          const result = await res.json()
          if (typeof result.text !== 'string' || !result.text.trim()) { end(msg.silent); return }
          cb.onResult(result.text.trim(), typeof result.confidence === 'number' ? result.confidence : 0)
          end()
        } catch { end(msg.network) }
        finally { clearTimeout(timeout) }
      }
      recorder.start()
      cb.onProvider?.('server')
      cb.onPartial(msg.recording)
      limit = setTimeout(stop,15000)
    } catch (err) { end((err as Error).name === 'NotAllowedError' ? msg.denied : msg.network) }
  }
  void run()
  return stop
}
export function startListening(lang:Lang, cb:SpeechCallbacks):()=>void {
  stopSpeaking()
  const Native = nativeRecognizer()
  const msg = messages[lang]
  if (!Native || failedNative.has(lang)) return record(lang,cb)
  const rec = new Native()
  rec.lang = locales[lang]; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1
  let received = false
  let error = false
  let closed = false
  function end() { if (!closed) { closed = true; cb.onEnd() } }
  rec.onresult = e => {
    if (closed) return
    const finalParts:string[] = []
    const partial:string[] = []
    const scores:number[] = []
    for (let i=e.resultIndex;i<e.results.length;i++) {
      const item = e.results[i]
      if (item.isFinal) {
        finalParts.push(item[0].transcript)
        if (item[0].confidence > 0 && item[0].confidence <= 1) scores.push(item[0].confidence)
      } else partial.push(item[0].transcript)
    }
    if (partial.length) cb.onPartial(partial.join(' '))
    if (finalParts.length) {
      received = true
      cb.onResult(finalParts.join(' ').trim(), scores.length ? Math.min(...scores) : 0)
    }
  }
  rec.onerror = e => {
    if (e.error === 'aborted') { end(); return }
    error = true
    if (['network','language-not-supported','service-not-allowed'].includes(e.error) && canRecord()) failedNative.add(lang)
    cb.onError(e.error === 'not-allowed' ? msg.denied : e.error === 'no-speech' ? msg.silent : msg.network)
    end()
  }
  rec.onend = () => { if (!closed && !received && !error) cb.onError(msg.silent); end() }
  try { rec.start(); cb.onProvider?.('browser') }
  catch { cb.onError(msg.network); end() }
  return () => { if (!closed) { try { rec.stop() } catch { end() } } }
}
