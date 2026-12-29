// Characters, their worlds, art and songs.
//
// song: drop an MP3 at assets/songs/<id>.mp3 to replace the demo track. Everything below is optional:
//   title, artist  shown in the game            bpm, offset   leave null to detect or read from the chart
//   startTime      where play begins (seconds)  endTime       null = startTime + 180
//   fadeIn/fadeOut seconds
//
// art: every image is listed once. h = how tall to draw it next to the main pose (1 = same).
//   turn = images for a full spin, alt = subtle swaps in calm parts, big = special / finale pose
const song = (id, o = {}) => ({ title: null, artist: null, file: `assets/songs/${id}.mp3`, chart: `assets/charts/${id}.json`, bpm: null, offset: null, startTime: 0, endTime: null, fadeIn: 0.5, fadeOut: 1.8, ...o });

export const CHARACTERS = [
  { id: 'guac', name: 'Guac the Dood', world: 'Earth', genre: 'Hybrid Trap Dubstep, Electro House', colors: ['#0f2410', '#3DAA4A', '#F28C28', '#F6EFD9'], font: 'Chewy', quote: "If it spins, it's alive.",
    art: { files: ['guac0', 'guac1', 'guac2', 'guac3', 'guac4'], pfp: 'guac-pfp', turn: [2, 3, 4], alt: [1] }, song: song('guac') },
  { id: 'bodhi', name: 'Bodhi the Buddha Betta', world: 'The Temple of Fortune', genre: 'Psytrance', colors: ['#120a2a', '#9B5DE5', '#3EE0D0', '#EDE7FF'], font: 'Marcellus', quote: 'Be the water. Then be the bubble.',
    art: { files: ['bodhi0'], crop: ['bodhi0', 0.22, 0.0, 0.56], float: true, scale: 0.86 }, song: song('bodhi') },
  { id: 'gastamon', name: 'Gastamon the Rasta Goat', world: 'Canaba Island', genre: 'Reggaestep', colors: ['#1a0f08', '#FFC72C', '#E4002B', '#FFF4D6'], font: 'Shrikhand', quote: 'One love, one riff, one more time.',
    art: { files: ['gastamon0', 'gastamon1', 'gastamon2'], pfp: 'gastamon-pfp', turn: [2, 1] }, song: song('gastamon') },
  { id: 'tobias', name: 'Tobias the Soul Toad', world: 'Poppy Pond', genre: 'Electro Soul, Trip Hop', colors: ['#1b120c', '#C8742E', '#E53935', '#F3E3C8'], font: 'Righteous', quote: 'Every scratch tells a story, baby.',
    art: { files: ['tobias0', 'tobias1', 'tobias2'], pfp: 'tobias-pfp', turn: [2, 1] }, song: song('tobias', { title: 'The Way (Guacdoodle Flip)', endTime: 213, bpm: 121, offset: 0 }) },
  { id: 'lionel', name: 'Lionel the Classical Lion', world: 'Goldenmane Kingdom', genre: 'Orchestral Bass', colors: ['#2a0710', '#C9A24B', '#f3d98b', '#FBF3E0'], font: 'Playfair Display', italic: true, quote: 'Fortissimo, darling. Always fortissimo.',
    art: { files: ['lionel0', 'lionel1', 'lionel2', 'lionel3', 'lionel4'], pfp: 'lionel-pfp', turn: [3, 4, 2], alt: [1, 3], h: [1, 1, 0.9, 1, 1] }, song: song('lionel') },
  { id: 'fabio', name: 'Fabio the Funky Flamingo', world: 'The Twisted Grove', genre: 'Disco House, Electro Swing, Moombahton', colors: ['#2b0a2e', '#FF5FA2', '#FFD23F', '#FFF0F7'], font: 'Monoton', quote: 'Stand on one leg. Dance with the other.',
    art: { files: ['fabio0'], pfp: 'fabio-pfp' }, song: song('fabio') },
  { id: 'drazzy', name: 'Drazzy the Rockstar Dragon', world: 'Firmament Caves', genre: 'Brostep, Metalstep, Electronicore', colors: ['#120404', '#E0201B', '#19D3FF', '#F5F5F5'], font: 'Metal Mania', quote: 'Turn it up until the sky cracks.',
    art: { files: ['drazzy0'], pfp: 'drazzy-pfp', scale: 1.05 }, song: song('drazzy') },
  { id: 'braxton', name: 'Braxton the Bodybuilder Bull', world: 'Farmtown', genre: 'Hardstyle, Jumpstyle', colors: ['#0e0e0e', '#39FF14', '#B5651D', '#EDEDED'], font: 'Anton', quote: 'Light weight. LIGHT WEIGHT.',
    art: { files: ['braxton0', 'braxton1'], pfp: 'braxton-pfp', turn: [1] }, song: song('braxton') },
  { id: 'jaylien', name: 'Jaylien the Trapstar Alien', world: 'City Block 69', genre: 'Dubstep, Deep Dub', colors: ['#050805', '#5BFF3B', '#FFC83D', '#FFFFFF'], font: 'Bungee', quote: 'Abducted the beat. Not giving it back.',
    art: { files: ['jaylien0', 'jaylien1', 'jaylien2'], pfp: 'jaylien-pfp', turn: [1, 2] }, song: song('jaylien') },
  { id: 'weston', name: 'Weston the Space Horse', world: 'Starship Ketasus', genre: 'Jump Up, Neurofunk', colors: ['#0a0b1f', '#FF7A00', '#2EE86F', '#FFF3E6'], font: 'Rye', quote: "This galaxy ain't big enough, partner.",
    art: { files: ['weston0', 'weston1', 'weston2', 'weston3', 'weston4'], pfp: 'weston-pfp', turn: [3, 2], alt: [1], big: 4, h: [1, 1, 1, 1, 1.02] }, song: song('weston') },
  { id: 'regiogie', name: 'Regiogie the Recycle Robot', world: 'The Abandoned World', genre: 'Chiptune, Glitch Hop, Complextro', colors: ['#0b2226', '#4FB3B4', '#F7C948', '#E8F6F2'], font: 'VT323', quote: 'Nothing is trash. Everything is a seed.',
    art: { files: ['regiogie0', 'regiogie1', 'regiogie2'], pfp: 'regiogie-pfp', turn: [1, 2, 1], alt: [1] }, song: song('regiogie') },
  { id: 'gandolph', name: 'Gandolph the Moggy Mage', world: 'The Magaia Mountains', genre: 'Experimental Bass, Ritual Bass, Weird Bass', colors: ['#12072b', '#A64DFF', '#7FF6FF', '#F2E9FF'], font: 'Cinzel Decorative', bold: true, quote: "Magic is just curiosity that didn't die.",
    art: { files: ['gandolph0', 'gandolph1'], pfp: 'gandolph-pfp', turn: [1] }, song: song('gandolph') },
  { id: 'strings', name: 'Dr. String Fingers', world: 'Location Unknown', genre: 'Horrorstep, Spooky Riddim', colors: ['#050505', '#E10600', '#8a8a8a', '#E9E4DA'], font: 'Pirata One', quote: 'Dance, little doodles. Dance.', boss: true,
    art: { files: ['strings0'], crop: ['strings0', 0.0, 0.0, 0.62], float: true, scale: 1.14 }, song: song('strings', { title: 'String Fingers Theme (WIP)', bpm: 145, offset: 0 }) },
];
// Characters without an MP3 of their own play this character's song. null locks them instead.
export const SHARED_SONG = 'tobias';
export const byId = (id) => CHARACTERS.find((c) => c.id === id);
