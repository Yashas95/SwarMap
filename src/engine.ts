import { extractOnline } from './services'

export type Lang = 'en' | 'hi' | 'kn'
export type Stage = 'describe' | 'start' | 'clarify' | 'destination' | 'review' | 'confirmed'
export type Landmark = {
  id: string; name: string; kind: string; confidence: number
  verification: 'reported' | 'resident-confirmed' | 'gps-observed'
  lat?: number; lng?: number; accuracy?: number
}
export type Relation = {
  from: string; to: string; instruction: string; distance?: string; turn?: string; spatial?: string
}
export type RouteState = {
  lang: Lang; stage: Stage; prompt: string; transcript: string[]
  nodes: Landmark[]; edges: Relation[]; steps: string[]; demo: boolean
  clarificationAnswered?: boolean; provider?: 'local' | 'model'
  repair?: { utterance:string; fragment:string; previousPrompt:string }
}

const copy = {
  en: {
    describe: 'Describe the way from a familiar landmark to your destination.',
    start: 'What named landmark should the visitor start from?',
    clarify: (s: string) => `Which ${s} do you mean? Say its name or a nearby identifying detail.`,
    destination: 'What should the visitor look for at the destination?',
    review: 'Does that sound right? Say “confirm”, or tell me which direction to change.',
    confirmed: 'Directions confirmed. Your address is ready.',
    sample: 'From the temple, take the second left near the banyan tree. My house is opposite the water tank.',
    unclear: 'Please repeat just the landmark or turn that was unclear.',
    correction: 'Which step should I change? Say, for example, “second left should be second right”.',
  },
  hi: {
    describe: 'किसी पहचान वाली जगह से अपनी मंज़िल तक का रास्ता बताइए।',
    start: 'यात्री किस नाम वाली जगह से चलना शुरू करे?',
    clarify: (s: string) => `आपने “${s}” कहा। उसका नाम या पास की कोई पहचान बताइए।`,
    destination: 'मंज़िल पर पहुँचकर यात्री को क्या दिखेगा?',
    review: 'क्या रास्ता सही है? “हाँ सही है” कहें या बदलाव बताइए।',
    confirmed: 'रास्ते की पुष्टि हो गई। आपका पता तैयार है।',
    sample: 'मंदिर से चलें, बरगद के पेड़ के पास दूसरी बाईं गली लें। मेरा घर पानी की टंकी के सामने है।',
    unclear: 'सिर्फ़ उस जगह या मोड़ का नाम फिर से बताइए।',
    correction: 'कौन सा मोड़ बदलना है? उदाहरण के लिए कहें “बाईं नहीं, दाईं”।',
  },
  kn: {
    describe: 'ಪರಿಚಿತ ಸ್ಥಳದಿಂದ ನಿಮ್ಮ ಗಮ್ಯಸ್ಥಾನಕ್ಕೆ ಹೋಗುವ ದಾರಿ ಹೇಳಿ.',
    start: 'ಪ್ರಯಾಣಿಕರು ಯಾವ ಹೆಸರಿನ ಸ್ಥಳದಿಂದ ಹೊರಡಬೇಕು?',
    clarify: (s: string) => `“${s}” ಎಂದಿರಿ. ಅದರ ಹೆಸರು ಅಥವಾ ಹತ್ತಿರದ ಗುರುತನ್ನು ಹೇಳಿ.`,
    destination: 'ಗಮ್ಯಸ್ಥಾನ ತಲುಪಿದಾಗ ಪ್ರಯಾಣಿಕರಿಗೆ ಏನು ಕಾಣಿಸುತ್ತದೆ?',
    review: 'ದಾರಿ ಸರಿಯೇ? “ಹೌದು ಸರಿ” ಹೇಳಿ ಅಥವಾ ಬದಲಾವಣೆ ತಿಳಿಸಿ.',
    confirmed: 'ದಾರಿಯನ್ನು ದೃಢಪಡಿಸಲಾಗಿದೆ. ನಿಮ್ಮ ವಿಳಾಸ ಸಿದ್ಧವಾಗಿದೆ.',
    sample: 'ದೇವಸ್ಥಾನದಿಂದ ಹೊರಡಿ, ಆಲದ ಮರದ ಬಳಿ ಎರಡನೇ ಎಡ ತಿರುವು ತೆಗೆದುಕೊಳ್ಳಿ. ನನ್ನ ಮನೆ ನೀರಿನ ಟ್ಯಾಂಕ್ ಎದುರು ಇದೆ.',
    unclear: 'ಸರಿಯಾಗಿ ಕೇಳಿಸದ ಸ್ಥಳ ಅಥವಾ ತಿರುವನ್ನು ಮಾತ್ರ ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ.',
    correction: 'ಯಾವ ತಿರುವು ಬದಲಿಸಬೇಕು? ಉದಾಹರಣೆಗೆ “ಎಡ ಅಲ್ಲ, ಬಲ” ಎಂದು ಹೇಳಿ.',
  },
}
export const sampleDirections = (lang: Lang) => copy[lang].sample
export const repeatPrompt = (lang: Lang) => copy[lang].unclear
// Browser confidence applies to the returned result, not to individual words.
// Verify one meaningful fragment; the full reconstructed route is read back at review.
export function requestRepeat(s:RouteState, heard:string):RouteState {
  const text = heard.trim().slice(0,3000)
  if (!text || s.repair) return {...s,prompt:s.repair ? s.prompt : repeatPrompt(s.lang)}
  const clauses = splitSteps(text)
  const fragment = clauses.find(part => turnPattern.test(part)) ?? clauses[0] ?? text
  const prompt = {
    en:`I heard “${fragment}”. Please repeat just this part, or say “yes” if I heard it correctly.`,
    hi:`मुझे “${fragment}” सुनाई दिया। सिर्फ़ यह हिस्सा दोहराएँ या सही है तो “हाँ” कहें।`,
    kn:`“${fragment}” ಎಂದು ಕೇಳಿಸಿತು. ಈ ಭಾಗ ಮಾತ್ರ ಮತ್ತೆ ಹೇಳಿ ಅಥವಾ ಸರಿಯಾಗಿದ್ದರೆ “ಹೌದು” ಹೇಳಿ.`,
  }[s.lang]
  return {...s,repair:{utterance:text,fragment,previousPrompt:s.prompt},prompt}
}
export function createRoute(lang: Lang = 'en', demo = false): RouteState {
  return { lang, demo, stage: 'describe', prompt: copy[lang].describe, nodes: [], edges: [], steps: [], transcript: [], provider: 'local' }
}

// These aliases identify words in the transcript. They are not a directory of places.
const vocabulary: [string, RegExp][] = [
  ['temple', /(?:temple|mandir|devasthana|मंदिर|मन्दिर|देवस्थान|टेंपल|ದೇವಸ್ಥಾನ|ದೇವಾಲಯ|ಟೆಂಪಲ್|ಗುಡಿ)/giu],
  ['tree', /(?:banyan(?: tree)?|bargad(?: ke ped)?|aalada mara|peepal(?: tree)?|neem(?: tree)?|बरगद(?: के पेड़)?|पीपल(?: के पेड़)?|ಆಲದ ಮರ|ಅರಳಿ ಮರ)/giu],
  ['water tank', /(?:water[ -]?tank|paani ki tanki|पानी की टंकी|ನೀರಿನ ಟ್ಯಾಂಕ್|ನೀರಿನ ತೊಟ್ಟಿ)/giu],
  ['station', /(?:metro station|railway station|station|स्टेशन|ನಿಲ್ದಾಣ)/giu],
  ['bus stop', /(?:bus (?:stop|stand)|बस (?:स्टॉप|अड्डा)|ಬಸ್ (?:ನಿಲ್ದಾಣ|ಸ್ಟಾಪ್))/giu],
  ['park', /(?:park|पार्क|ಉದ್ಯಾನ(?:ವನ)?|ಪಾರ್ಕ್)/giu],
  ['shop', /(?:tea (?:stall|shop)|bakery|shop|store|café|cafe|दुकान|चाय की टपरी|ಅಂಗಡಿ|ಬೇಕರಿ)/giu],
  ['school', /(?:school|स्कूल|विद्यालय|ಶಾಲೆ)/giu],
  ['clinic', /(?:clinic|hospital|अस्पताल|क्लिनिक|ಆಸ್ಪತ್ರೆ|ಕ್ಲಿನಿಕ್)/giu],
  ['market', /(?:market|bazaar|बाज़ार|बाजार|ಮಾರುಕಟ್ಟೆ)/giu],
  ['junction', /(?:junction|circle|चौराहा|ಚೌಕ|ವೃತ್ತ)/giu],
  ['home', /(?:(?:(?:blue|red|green|yellow|white|pink)\s+)?(?:house|home|gate)|\bghar\b|\bmane\b|दरवाज़ा|गेट|(?:नीला |लाल )?घर|(?:ನೀಲಿ |ಕೆಂಪು )?ಮನೆ|ಗೇಟ್)/giu],
]
const place = (name: string, kind: string, i: number, confidence = 0.78): Landmark => ({
  id: `n${i + 1}`, name: name.trim(), kind, confidence, verification: 'reported',
})
function landmarks(text: string): Landmark[] {
  const hits: { at: number; end: number; name: string; kind: string }[] = []
  for (const [kind, pattern] of vocabulary) {
    for (const match of text.matchAll(pattern)) {
      const at = match.index ?? 0
      let name = match[0]
      // Preserve explicitly named landmarks such as "Bull Temple" and "Freedom Park".
      const prefix = text.slice(0, at).match(/(?:^|\b(?:from|near|at|opposite|beside|past|towards?|the)\s+)((?:[A-Z][\w'-]*\s+){1,4})$/)
      if (prefix && !/^(?:From|The|Go|Start|Turn|Take|My|Our|Near|Past|At|Stop|Behind|Opposite|Then)\b/.test(prefix[1])) name = prefix[1] + name
      const lowerNamed = text.slice(0, at).match(/\b(?:from|near|past|opposite|beside|at)\s+(?:the\s+)?([\p{L}'-]+(?:\s+[\p{L}'-]+){0,3})\s+$/iu)
      if (lowerNamed && !/\b(?:the|my|a|our|small|big|old|near|then|turn|take|left|right)\b/i.test(lowerNamed[1])) name = lowerNamed[1] + ' ' + name
      hits.push({ at, end: at + match[0].length, name, kind })
    }
  }
  hits.sort((a, b) => a.at - b.at || b.end - a.end)
  const result: Landmark[] = []
  let previousEnd = -1
  for (const hit of hits) {
    if (hit.at < previousEnd || result.some(n => n.name.toLocaleLowerCase() === hit.name.toLocaleLowerCase())) continue
    result.push(place(hit.name, hit.kind, result.length))
    previousEnd = hit.end
  }
  return result
}
function splitSteps(text: string): string[] {
  return text.split(/(?<!\d)\.(?=\s|$)|[।;!?\n]+|,\s*|\b(?:and then|then)\b/iu).map(x => x.trim()).filter(Boolean)
}
const turnPattern = /(?:(?:first|second|third|1st|2nd|3rd|doosr[ai]|dusr[ai]|eradane|पहली|पहला|दूसरी|दूसरा|तीसरी|ಮೊದಲ|ಎರಡನೇ|ಮೂರನೇ)\s+)?(?:left|right|straight|seedh[ae]|sidha|baayen|daayen|ಬಲ|बाएं|बाएँ|बाईं|बायाँ|दाएं|दाएँ|दाईं|दायाँ|सीधे|ಎಡ|ನೇರ)/iu
const relationPattern = /opposite|across from|near|beside|next to|behind|in front of|past|saamne|\bpaas\b|hattira|eduru|सामने|पास|पीछे|बगल|ಎದುರು|ಬಳಿ|ಹತ್ತಿರ|ಹಿಂದೆ/iu
function graph(nodes: Landmark[], steps: string[]): Relation[] {
  const edges: Relation[] = []
  let previous: Landmark | undefined
  let pending: string[] = []
  for (const step of steps) {
    const named = nodes.map(n => ({ n, at: step.toLocaleLowerCase().indexOf(n.name.toLocaleLowerCase()) }))
      .filter(x => x.at >= 0).sort((a,b) => a.at - b.at).map(x => x.n)
    if (!named.length) { pending.push(step); continue }
    const instruction = [...pending,step].join(', ')
    pending = []
    const turn = instruction.match(turnPattern)?.[0]
    const spatial = instruction.match(relationPattern)?.[0]
    const distance = instruction.match(/\d+(?:\.\d+)?\s*(?:kilomet(?:er|re)s?|meters?|metres?|km|m\b|feet|steps?|मीटर|कदम|ಮೀಟರ್|ಹೆಜ್ಜೆ)/iu)?.[0]
    for (const [index,node] of named.entries()) {
      if (previous && previous.id !== node.id) {
        const edge:Relation = { from: previous.id, to: node.id, instruction }
        if (index === 0) {
          if (turn) edge.turn = turn
          if (distance) edge.distance = distance
        }
        // In "my house is opposite the tank", opposite connects house and tank.
        // It does not describe the preceding waypoint's relationship to the house.
        if (spatial && (named.length === 1 || index > 0)) edge.spatial = spatial
        edges.push(edge)
      }
      previous = node
    }
  }
  return edges
}
const generic = /^(?:temple|mandir|devasthana|मंदिर|मन्दिर|देवस्थान|टेंपल|ದೇವಸ್ಥಾನ|ದೇವಾಲಯ|ಟೆಂಪಲ್|ಗುಡಿ|park|पार्क|ಪಾರ್ಕ್|school|स्कूल|ಶಾಲೆ|shop|दुकान|ಅಂಗಡಿ|station|स्टेशन|ನಿಲ್ದಾಣ|bus stop|bus stand)$/iu
const fromPattern = /\b(?:from|start at|starting at|begin at|start near|se|inda)\b|से|ದಿಂದ|ಇಂದ/iu
const arrivalPattern = /\b(?:house|home|gate|ghar|mane|destination|arrive|stop at|ends? at|reach|finish at)\b|घर|मंज़िल|मंजिल|पहुँच|ಮನೆ|ಗಮ್ಯ|ತಲುಪ/iu
const isAffirm = (s: string) => /^(?:yes(?:[, ]+(?:that's |that is |it is )?(?:right|correct))?|yes please|correct|confirm(?: it| address| the route)?|save(?: it| address)?|that's right|looks good|हाँ(?: सही है)?|हां(?: सही है)?|सही(?: है)?|पुष्टि करें|ಹೌದು(?: ಸರಿ)?|ಸರಿ|ದೃಢಪಡಿಸಿ)[.!।\s]*$/iu.test(s)
function withPrompt(s: RouteState, stage: Stage, prompt: string): RouteState {
  return { ...s, stage, prompt, edges: graph(s.nodes, s.steps) }
}
function review(s: RouteState) {
  return withPrompt(s, 'review', s.steps.join('. ') + '. ' + copy[s.lang].review)
}
function next(s: RouteState, knownStart = false): RouteState {
  const c = copy[s.lang]
  if (!s.nodes.length || (!knownStart && !s.clarificationAnswered && !fromPattern.test(s.steps[0] ?? ''))) return withPrompt(s, 'start', c.start)
  if (generic.test(s.nodes[0].name) && !s.clarificationAnswered) return withPrompt(s, 'clarify', c.clarify(s.nodes[0].name))
  if (s.nodes.length < 2 || !arrivalPattern.test(s.steps.join(' '))) return withPrompt(s, 'destination', c.destination)
  return review(s)
}
export function confirmRoute(s: RouteState): RouteState {
  if (s.stage !== 'review') return s
  return withPrompt({ ...s, nodes: s.nodes.map(n => n.verification === 'reported' ? { ...n, verification: 'resident-confirmed' } : n) }, 'confirmed', copy[s.lang].confirmed)
}
export function attachGPS(s: RouteState, nodeId: string, lat: number, lng: number, accuracy: number): RouteState {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(accuracy) || accuracy < 0 || Math.abs(lat) > 90 || Math.abs(lng) > 180) return s
  return { ...s, nodes: s.nodes.map(n => n.id === nodeId ? { ...n, lat, lng, accuracy, verification: 'gps-observed' } : n) }
}
function fixTurn(s: RouteState, text: string): RouteState | undefined {
  const turns = [...text.matchAll(new RegExp(turnPattern.source, 'giu'))].map(m => m[0])
  if (!turns.length) return
  const negatedLast = /\b(?:not|instead of)\s+(?:the\s+)?(?:first |second |third )?(?:left|right|straight)\b/iu.test(text) && turns.length === 2 && !/^\s*not\b/i.test(text)
  const target = negatedLast ? turns[0] : turns.at(-1)!
  const prior = turns.length > 1 ? (negatedLast ? turns.at(-1)! : turns[0]) : ''
  const candidates = s.steps.map((step, i) => ({ i, turn: step.match(turnPattern)?.[0] })).filter(x => x.turn)
  const matches = prior ? candidates.filter(x => x.turn!.toLocaleLowerCase().includes(prior.toLocaleLowerCase())) : candidates
  if (matches.length !== 1) return
  const steps = [...s.steps]
  // Keep an existing ordinal when the correction only changes the turn direction.
  const ordinal = matches[0].turn!.match(/^(?:first|second|third|1st|2nd|3rd|पहली|पहला|दूसरी|दूसरा|तीसरी|ಮೊದಲ|ಎರಡನೇ|ಮೂರನೇ)\s+/iu)?.[0]
  steps[matches[0].i] = steps[matches[0].i].replace(turnPattern, ordinal && !target.includes(' ') ? ordinal + target : target)
  return review({ ...s, steps })
}
function merge(nodes: Landmark[], additions: Landmark[]) {
  const result = [...nodes]
  for (const n of additions) if (!result.some(old => old.name.toLocaleLowerCase() === n.name.toLocaleLowerCase())) result.push({ ...n, id: `n${result.length + 1}` })
  return result
}
export function advanceRoute(state: RouteState, input: string): RouteState {
  const text = input.trim().slice(0, 3000)
  if (!text || state.stage === 'confirmed') return state
  if (state.repair) {
    const {utterance,fragment,previousPrompt} = state.repair
    return advanceRoute({...state,repair:undefined,prompt:previousPrompt},isAffirm(text) ? utterance : utterance.replace(fragment,()=>text))
  }
  const s = { ...state, transcript: [...state.transcript, text] }
  const c = copy[s.lang]
  if (s.stage === 'review') {
    if (isAffirm(text)) return confirmRoute(s)
    if (!fromPattern.test(text)) {
      const swap = text.match(/(?:replace|change)\s+(.+?)\s+(?:with|to)\s+(.+)/iu)
      if (swap) {
        const old = s.nodes.find(n => n.name.toLowerCase() === swap[1].trim().toLowerCase())
        if (old) {
          const name = swap[2].trim().replace(/[.!]+$/, '')
          const nodes = s.nodes.map(n => n.id === old.id ? place(name, 'landmark', 0, 0.85) : n).map((n,i) => ({...n,id:s.nodes[i].id}))
          return review({ ...s, nodes, steps: s.steps.map(step => step.replace(old.name, name)) })
        }
      }
      const fixed = fixTurn(s, text)
      if (fixed) return fixed
      return { ...s, prompt: c.correction }
    }
  }
  if (s.stage === 'clarify' || s.stage === 'start') {
    if (isAffirm(text) || generic.test(text)) return { ...s, prompt: c.start }
    const name = text.replace(/^(?:it(?:’s|'s| is)|start (?:at|from)|from)\s+(?:the\s+)?/iu, '').replace(/[.!।]+$/u, '').trim()
    if (!name) return s
    const prior = s.nodes[0]
    const rename = s.stage === 'clarify' && prior
    const start = place(name, rename ? prior.kind : 'start', 0, 0.9)
    const nodes = rename ? [{ ...start, id: prior.id }, ...s.nodes.slice(1)] : [start, ...s.nodes.filter(n => n.name.toLowerCase() !== name.toLowerCase())].map((n,i) => ({ ...n, id: `n${i+1}` }))
    const steps = rename ? s.steps.map(step => step.replace(prior.name, name)) : [name, ...s.steps]
    return next({ ...s, nodes, steps, clarificationAnswered: true }, true)
  }
  if (s.stage === 'destination') {
    if (isAffirm(text)) return { ...s, prompt: c.destination }
    const found = landmarks(text)
    const nodes = merge(s.nodes, found.length ? found : [place(text, 'destination', s.nodes.length, 0.85)])
    return review({ ...s, nodes, steps: [...s.steps, ...splitSteps(text)] })
  }
  return next({ ...s, nodes: landmarks(text), steps: splitSteps(text), clarificationAnswered: false })
}

export async function advanceRouteWithProvider(state: RouteState, text: string): Promise<RouteState> {
  const local = advanceRoute(state, text)
  if (state.demo || state.repair || state.stage !== 'describe' || !text.trim()) return local
  try {
    const parsed = await extractOnline(text, state.lang)
    if (!parsed) return local
    // Require every proposed name and instruction to occur in the actual utterance.
    const includes = (value: string) => typeof value === 'string' && !!value.trim() && text.toLocaleLowerCase().includes(value.toLocaleLowerCase())
    const names = parsed.landmarks.filter(includes).slice(0, 20)
    const nodes = names.map((name,i) => local.nodes.find(n => n.name.toLocaleLowerCase() === name.toLocaleLowerCase()) ?? place(name, 'landmark', i, 0.7))
    const combined = merge(nodes,local.nodes.filter(n => !names.some(name => name.toLowerCase().includes(n.name.toLowerCase()))))
      .sort((a,b) => text.toLowerCase().indexOf(a.name.toLowerCase()) - text.toLowerCase().indexOf(b.name.toLowerCase()))
      .map((n,i) => ({...n,id:`n${i+1}`}))
    const updated = next({ ...local, nodes: combined, provider:'model' })
    if (parsed.clarification && updated.stage === 'clarify') return { ...updated, prompt: parsed.clarification.slice(0,250) }
    return updated
  } catch { return local }
}
