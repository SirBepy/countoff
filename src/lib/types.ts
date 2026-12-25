export type MoveId = string

/** A looping figure the dancer's puck draws while this move runs. It leaves nothing
 *  behind when the block ends, which is the whole difference from `MoveTurn`. */
export type MoveShape = 'wiggle' | 'bounce' | 'shake' | 'pulse' | 'sway' | 'drop' | 'reach' | 'step' | 'still'

/** Degrees a move turns the dancer, positive clockwise. A multiple of 360 lands them
 *  where they started; a half turn leaves them facing away until another turn brings
 *  them round, which is why facing is derived from the whole run and never stored. */
export type MoveTurn = 180 | -180 | 360 | -360

export interface Move {
  id: MoveId
  name: string
  beats: number
  /** 1 chill, 2 medium, 3 big. Drives the block colour so the sheet reads as a shape. */
  energy: 1 | 2 | 3
  note?: string
  builtin?: boolean
  /** Manual rail position from dragging to reorder; absent until the first drag. */
  order?: number
  /** How the puck reads on the floor while this runs. Absent draws it still. */
  shape?: MoveShape
  /** Absent leaves the dancer facing where they already were. */
  turn?: MoveTurn
}

export interface LyricLine {
  id: string
  /** Seconds into the audio file. */
  time: number
  text: string
  /** Time in the source track's own timeline, kept so a re-fit stays lossless. Absent on hand-placed lines. */
  srcTime?: number
}

/** One song inside the medley. Cut markers are the boundaries between segments. */
export interface Segment {
  id: string
  name: string
  /** Seconds into the audio file where this song starts. */
  start: number
  bpm: number
  /** Absolute time of the first downbeat at or after `start`. */
  anchor: number
  /** Seconds of blend before this song takes over; 0 on the first segment. */
  transitionIn: number
  /** The row/count unit for this song, e.g. 8 for an 8-count, 6 for a 6-count. */
  countsPerRow: number
  lyrics: LyricLine[]
  /** Maps a line's `srcTime` onto this cut: placed time = srcTime * scale + offset.
   * Lines with no `srcTime` (hand-placed) are never touched by it. */
  fit: { offset: number; scale: number }
  /** Set by a one-tap "no lyrics for this one" in setup step 3. Distinguishes a
   *  deliberately instrumental song from one whose lyrics step was simply never
   *  visited - an empty `lyrics` array alone can't tell those apart. */
  noLyrics?: boolean
  lrcSource?: string
}

/**
 * A moment worth choreographing to: a twirl over a DJ blend, a riser, a drop.
 * A segment boundary is different, it starts a song with its own tempo.
 */
export interface Marker {
  id: string
  time: number
  label: string
}

export interface Block {
  id: string
  segmentId: string
  /** Absent on a comment: a block that spans counts carrying only its `note`. */
  moveId?: MoveId
  /** Beat index relative to the segment's anchor. */
  startBeat: number
  beats: number
  /** Annotates this one placement, unlike `Move.note` which is shared by every copy.
   * On a comment block it is the whole content, not an annotation. */
  note?: string
  /** Who does this one. Absent is everyone, which is what every placement meant before
   * the cast could be named, so no saved project needs rewriting. Person or group ids;
   * it rides on the placement and never on the library move, because the same move is
   * everyone's in one song and one dancer's in the next. */
  for?: string[]
}

/** A saved selection of dancers, e.g. the bridesmaids. A `for` list stores the group's
 *  id rather than its members, so adding someone to it updates every placement at once. */
export interface Group {
  id: string
  name: string
  members: string[]
}

/** A block with no move is a comment; its `note` is the text on the sheet. */
export const isComment = (block: Block) => !block.moveId

/** A named edge of the floor, in the vocabulary of what is drawn on screen: back is
 *  row 0, front the row nearest the audience, left and right the drawn sides. */
export type Side = 'back' | 'front' | 'left' | 'right'

/** Someone dancing. Colour and initials are what identify them on the floor at a glance. */
export interface Person {
  id: string
  name: string
  /** Up to two characters on the puck, seeded from the name but editable for two Anas. */
  initials: string
  colour: string
  /** This dancer's default wing, until one movement overrides it. Absent picks the nearest edge. */
  side?: Side
}

/** One person getting somewhere. `beat` is the arrival, not the departure: the walk
 *  is fitted into the `travel` counts in front of it. A null `to` walks them off. */
export interface Movement {
  id: string
  personId: string
  segmentId: string
  /** Beat index relative to the segment's anchor, like `Block.startBeat`. */
  beat: number
  travel: number
  to: { col: number; row: number } | null
  note?: string
  /** Overrides `Person.side` for this one entrance or exit. */
  side?: Side
}

export interface FloorSize {
  cols: number
  rows: number
}

/** The chair being wheeled somewhere mid-number. Same shape as `Movement` minus the
 *  dancer, and `to` is never null: a chair has nowhere to walk off to. */
export interface FocusKey {
  id: string
  segmentId: string
  /** Beat index relative to the segment's anchor, like `Movement.beat`. */
  beat: number
  travel: number
  to: { col: number; row: number }
}

/** What the dancers face: a crowd along the front edge, or one seated person. `col`/`row`
 *  is where that chair starts; `keys` moves it from there, and its absence is the whole
 *  migration story for a project saved before the chair could move. */
export type Focus =
  | { kind: 'audience' }
  | { kind: 'person'; name: string; col: number; row: number; keys?: FocusKey[] }

/** Normalized to the source frame, 0..1 with `x`/`y` the top-left corner. */
export interface Crop {
  x: number
  y: number
  w: number
  h: number
}

/** One filmed run, uploaded once and shared by every clip cut out of it. */
export interface Take {
  id: string
  name: string
  /** Absent while the upload is still going, so clips can be laid against it meanwhile. */
  url?: string
  duration: number
  bytes: number
  /** How the camera framed this footage. Absent shows the whole frame, and every clip
   *  cut from this take inherits whatever is set here. */
  crop?: Crop
}

/** A stretch of one take over the song. Anchored in seconds, not counts like everything
 *  else timed here: the footage is of this exact audio, so a tempo edit must not slide it. */
export interface Clip {
  id: string
  takeId: string
  songStart: number
  /** In and out points inside the take, in the take's own seconds. */
  srcIn: number
  srcOut: number
  /** Who this footage is for, read exactly like `Block.for`: absent is everyone, and a
   * tagged clip shadows the untagged one over the seconds it covers. */
  for?: string[]
}

export interface Project {
  id: string
  name: string
  audioName: string
  duration: number
  segments: Segment[]
  blocks: Block[]
  /** The dancer has left setup for the sheet at least once. Absent on older projects,
   *  which then land by whether any move is placed, as they always have. */
  setupDone?: boolean
  moves: Move[]
  markers: Marker[]
  people: Person[]
  groups: Group[]
  movements: Movement[]
  takes: Take[]
  clips: Clip[]
  floor: FloorSize
  /** Counts a new movement's walk takes, until that one is retimed. */
  walkCounts: number
  /** Timeline lanes kept in view while the rest scroll. Person ids, plus `moves`. */
  pinned: string[]
  focus: Focus
  /** Present once this project has been shared: the unguessable path segment in /v/<token>. */
  shareToken?: string
  updatedAt: number
}
