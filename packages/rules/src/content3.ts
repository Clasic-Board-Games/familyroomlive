// Packs for Codeword Crew and Buzz Off! Every line is original to Living Room Live.
// Levels nest the same way as content.ts: a Kids table only gets Kids lines.
import type { Level } from './content.js';
import { CODEWORDS_MORE } from './packs/more.js';
import { rows } from './packs/parse.js';
import { TRIVIA_FAMILY, TRIVIA_KIDS, TRIVIA_TEEN } from './packs/trivia.js';

/** Codeword Crew: grid words. `h` is a hint a bot clue-giver can use (and bots guess with). All family-safe. */
export interface CodeWord { w: string; h: string }
const cw = (list: string): CodeWord[] => list.split(',').map(x => { const [w, h] = x.trim().split(':'); return { w, h }; });
export const CODEWORDS: CodeWord[] = cw(`Apple:Fruit, Banana:Fruit, Cherry:Fruit, Grape:Fruit, Lemon:Sour, Carrot:Garden, Pumpkin:Garden, Corn:Garden,
  Pizza:Cheese, Pancake:Breakfast, Cookie:Bake, Cake:Bake, Bread:Bake, Honey:Bee, Popcorn:Movie, Ticket:Movie,
  Lion:Zoo, Zebra:Zoo, Giraffe:Zoo, Monkey:Zoo, Penguin:Ice, Polar bear:Ice, Igloo:Ice, Snowman:Ice,
  Shark:Ocean, Whale:Ocean, Octopus:Ocean, Crab:Beach, Shell:Beach, Sandcastle:Beach, Surfboard:Beach, Island:Beach,
  Rocket:Space, Moon:Space, Star:Space, Planet:Space, Comet:Space, Robot:Machine, Computer:Machine, Clock:Time,
  Calendar:Time, Birthday:Party, Balloon:Party, Present:Party, Candle:Party, Piano:Music, Drum:Music, Guitar:Music,
  Trumpet:Music, Soccer:Sport, Basketball:Sport, Tennis:Sport, Skates:Sport, Bicycle:Ride, Train:Ride, Bus:Ride,
  Boat:Ride, Airplane:Fly, Kite:Fly, Bird:Fly, Butterfly:Fly, Bee:Buzz, Dragon:Castle, Knight:Castle, Crown:Castle,
  Wizard:Magic, Wand:Magic, Hat:Magic, Ghost:Spooky, Spider:Spooky, Bat:Spooky, Pirate:Treasure, Map:Treasure,
  Gold:Treasure, Key:Lock, Door:House, Window:House, Chimney:House, Garden:Flower, Rose:Flower, Sunflower:Flower,
  Tree:Forest, Bear:Forest, Owl:Night, Pillow:Night, Blanket:Night, Lamp:Light, Sun:Light, Rainbow:Rain,
  Umbrella:Rain, Cloud:Rain, Puddle:Rain, Volcano:Hot, Fire:Hot, Desert:Hot, Mountain:Climb, Ladder:Climb,
  Doctor:Hospital, Nurse:Hospital, Teacher:School, Pencil:School, Backpack:School, Library:Book, Story:Book, Farm:Barn,
  Cow:Barn, Horse:Barn, Tractor:Barn, Chicken:Egg, Nest:Egg, Dinosaur:Fossil, Bone:Fossil, Camera:Photo,
  Mirror:Glass, Bubble:Soap, Bath:Soap, Toothbrush:Soap,
  ${CODEWORDS_MORE}`);

/** Buzz Off! trivia. `a[0]` is the right answer; choices are shuffled when shown. */
export interface BuzzQ { id: string; level: Level; q: string; a: [string, string, string, string] }
const bq = (id: string, level: Level, q: string, a: string): BuzzQ => ({ id, level, q, a: a.split('|') as BuzzQ['a'] });
export const BUZZ: BuzzQ[] = [
  bq('b01', 'kids', 'How many legs does a spider have?', '8|6|10|4'),
  bq('b02', 'kids', 'What color do you get when you mix blue and yellow?', 'Green|Purple|Orange|Brown'),
  bq('b03', 'kids', 'Which animal is known for its very long neck?', 'Giraffe|Elephant|Kangaroo|Camel'),
  bq('b04', 'kids', 'What do bees make?', 'Honey|Milk|Butter|Jam'),
  bq('b05', 'kids', 'How many days are in a week?', '7|5|10|12'),
  bq('b06', 'kids', 'Which planet do we live on?', 'Earth|Mars|Jupiter|Venus'),
  bq('b07', 'kids', 'What is frozen water called?', 'Ice|Steam|Fog|Sand'),
  bq('b08', 'kids', 'Which of these is a baby cat?', 'Kitten|Puppy|Calf|Foal'),
  bq('b09', 'kids', 'How many sides does a triangle have?', '3|4|5|6'),
  bq('b10', 'kids', 'Which season comes after winter?', 'Spring|Summer|Autumn|Winter again'),
  bq('b11', 'kids', 'What do caterpillars turn into?', 'Butterflies|Frogs|Spiders|Birds'),
  bq('b12', 'kids', 'Which fruit is yellow and curved?', 'Banana|Apple|Grape|Cherry'),
  bq('b13', 'kids', 'What is the biggest animal in the ocean?', 'Blue whale|Shark|Octopus|Dolphin'),
  bq('b14', 'kids', 'Which shape has no corners?', 'Circle|Square|Triangle|Star'),
  bq('b15', 'kids', 'What sound does a cow make?', 'Moo|Oink|Baa|Quack'),
  bq('b16', 'kids', 'How many wheels does a bicycle have?', '2|3|4|1'),
  bq('b17', 'kids', 'Which of these lays eggs?', 'Chicken|Dog|Cat|Horse'),
  bq('b18', 'kids', 'What color is the sky on a clear day?', 'Blue|Green|Pink|Gray'),
  bq('b19', 'kids', 'Which month comes right after January?', 'February|March|December|June'),
  bq('b20', 'kids', 'What do you call a group of stars that makes a picture?', 'Constellation|Galaxy|Comet|Orbit'),
  bq('b21', 'kids', 'Which animal says "hoot"?', 'Owl|Duck|Pig|Sheep'),
  bq('b22', 'kids', 'How many minutes are in an hour?', '60|100|30|24'),
  bq('b23', 'kids', 'Which of these is a vegetable?', 'Carrot|Strawberry|Cookie|Cheese'),
  bq('b24', 'kids', 'What do plants need from the sun?', 'Light|Sand|Ice|Wind'),
  bq('b30', 'family', 'Which planet is known as the Red Planet?', 'Mars|Venus|Saturn|Mercury'),
  bq('b31', 'family', 'How many continents are there?', '7|5|6|8'),
  bq('b32', 'family', 'What is the largest planet in our solar system?', 'Jupiter|Saturn|Neptune|Earth'),
  bq('b33', 'family', 'Which gas do plants take in from the air?', 'Carbon dioxide|Oxygen|Helium|Nitrogen'),
  bq('b34', 'family', 'How many strings does a standard violin have?', '4|6|5|3'),
  bq('b35', 'family', 'What is the hardest natural material?', 'Diamond|Gold|Iron|Granite'),
  bq('b36', 'family', 'Which ocean is the largest?', 'Pacific|Atlantic|Indian|Arctic'),
  bq('b37', 'family', 'How many players are on a soccer team on the field?', '11|9|10|12'),
  bq('b38', 'family', 'What is the boiling point of water in Celsius at sea level?', '100°|90°|120°|212°'),
  bq('b39', 'family', 'Which bird is a symbol of peace?', 'Dove|Eagle|Crow|Parrot'),
  bq('b40', 'family', 'Which instrument has 88 keys?', 'Piano|Organ|Accordion|Harp'),
  bq('b41', 'family', 'What is the tallest kind of animal?', 'Giraffe|Elephant|Moose|Ostrich'),
  bq('b42', 'family', 'How many bones does an adult human have?', '206|150|300|412'),
  bq('b43', 'family', 'Which is the closest star to Earth?', 'The Sun|Polaris|Sirius|Vega'),
  bq('b44', 'family', 'What do you call a word that reads the same backwards?', 'Palindrome|Acronym|Synonym|Rhyme'),
  bq('b45', 'family', 'How many hours are in two days?', '48|24|36|72'),
  bq('b46', 'family', 'Which animal can sleep standing up?', 'Horse|Cat|Rabbit|Hamster'),
  bq('b47', 'family', 'What color is an emerald?', 'Green|Red|Blue|Purple'),
  bq('b48', 'family', 'Which of these is a mammal?', 'Dolphin|Shark|Trout|Octopus'),
  bq('b49', 'family', 'What is the main ingredient in guacamole?', 'Avocado|Pea|Lime|Cucumber'),
  bq('b50', 'family', 'How many sides does a hexagon have?', '6|5|7|8'),
  bq('b51', 'family', 'Which planet has the most famous rings?', 'Saturn|Mars|Earth|Mercury'),
  bq('b52', 'family', 'What is the largest organ of the human body?', 'Skin|Heart|Liver|Brain'),
  bq('b53', 'family', 'Which of these is not a primary color of light?', 'Yellow|Red|Green|Blue'),
  bq('b54', 'teen', 'What is the chemical symbol for gold?', 'Au|Ag|Go|Gd'),
  bq('b55', 'teen', 'In which year did humans first land on the Moon?', '1969|1959|1972|1981'),
  bq('b56', 'teen', 'What is the square root of 144?', '12|14|11|16'),
  bq('b57', 'teen', 'Which part of the cell holds most of its DNA?', 'Nucleus|Membrane|Ribosome|Cytoplasm'),
  bq('b58', 'teen', 'What is the fastest land animal?', 'Cheetah|Pronghorn|Lion|Greyhound'),
  bq('b59', 'teen', 'How many degrees are in a right angle?', '90|45|180|60'),
  ...rows(TRIVIA_KIDS).map(([text, ...a], i) => bq(`bk${i}`, 'kids', text, a.join('|'))),
  ...rows(TRIVIA_FAMILY).map(([text, ...a], i) => bq(`bf${i}`, 'family', text, a.join('|'))),
  ...rows(TRIVIA_TEEN).map(([text, ...a], i) => bq(`bt${i}`, 'teen', text, a.join('|'))),
];
