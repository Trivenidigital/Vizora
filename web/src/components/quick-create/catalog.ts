import { flyerPalettes } from '@/theme/palette.js';

export const QUICK_PATH = '/dashboard/templates/quick-create';
export const formats = {
  TV: [1920, 1080],
  Poster: [1080, 1920],
  Square: [1080, 1080],
} as const;
export type Format = keyof typeof formats;
export type Currency = 'INR' | 'USD';
export type Industry = 'Restaurant' | 'Grocery';
export type Layout =
  | 'arch'
  | 'round'
  | 'cover'
  | 'split'
  | 'print'
  | 'sun'
  | 'menu'
  | 'tiles';
export const palettes = flyerPalettes;
export type Palette = keyof typeof palettes;
export const photos = {
  lunch: 'Dum biryani',
  breakfast: 'Masala dosa',
  dinner: 'Paneer curry',
  thali: 'Veg thali',
  idli: 'Idli',
  vada: 'Medu vada',
  poori: 'Poori bhaji',
  samosa: 'Samosas',
  chaat: 'Pani puri',
  chole: 'Chole bhature',
  tikka: 'Paneer tikka',
  naan: 'Garlic naan',
  chicken: 'Butter chicken',
  fish: 'Fish fry',
  kebab: 'Chicken kebab',
  dal: 'Dal makhani',
  noodles: 'Hakka noodles',
  chai: 'Masala chai',
  lassi: 'Mango lassi',
  jamun: 'Gulab jamun',
  mithai: 'Mithai',
  rice: 'Basmati rice',
  atta: 'Atta',
  lentils: 'Toor dal',
  chana: 'Kabuli chana',
  spices: 'Spices',
  oil: 'Cooking oil',
  ghee: 'Ghee',
  paneer: 'Paneer',
  nuts: 'Dry fruits',
  mango: 'Mangoes',
  okra: 'Bhindi',
  tomato: 'Tomatoes',
  onion: 'Red onions',
  chilli: 'Green chillies',
  coriander: 'Coriander',
  eggplant: 'Brinjal',
  coconut: 'Coconuts',
  banana: 'Bananas',
  citrus: 'Oranges',
} as const;
export type Photo = keyof typeof photos;
export function asset(photo: Photo) {
  const source = ['lunch', 'breakfast', 'dinner', 'citrus'].includes(photo)
    ? 'studio'
    : 'quick-create';
  return '/' + source + '/' + photo + '.webp';
}

export interface Item {
  name: string;
  photo: Photo;
  image?: string;
  prices: Record<Currency, string>;
  units: Record<Currency, string>;
}
export interface Template {
  id: string;
  industry: Industry;
  group: string;
  title: string;
  line: string;
  palette: Palette;
  layout: Layout;
  items: Item[];
}
export interface Flyer extends Template {
  brand: string;
  logo?: string;
  currency: Currency;
  format: Format;
}
function item(
  photo: Photo,
  inr: number,
  usd: number,
  unit = '',
  name: string = photos[photo],
  usUnit = unit,
): Item {
  return {
    name,
    photo,
    prices: { INR: String(inr), USD: usd.toFixed(2) },
    units: { INR: unit, USD: usUnit },
  };
}
function restaurant(
  id: string,
  group: string,
  title: string,
  line: string,
  layout: Layout,
  palette: Palette,
  ...items: Item[]
): Template {
  return {
    industry: 'Restaurant',
    id,
    group,
    title,
    line,
    layout,
    palette,
    items,
  };
}
function grocery(...args: Parameters<typeof restaurant>): Template {
  return { ...restaurant(...args), industry: 'Grocery' };
}
const biryani = item('lunch', 249, 14.99);
const dosa = item('breakfast', 99, 9.99);
const thali = item('thali', 199, 13.99);
const paneer = item('dinner', 189, 12.99);
const idli = item('idli', 59, 5.99, '2 pc');
const vada = item('vada', 69, 6.49, '2 pc');
const chaat = item('chaat', 79, 6.99, '6 pc');
const chai = item('chai', 35, 2.49);
const naan = item('naan', 65, 3.99);
const lassi = item('lassi', 99, 5.49);
const jamun = item('jamun', 69, 4.99, '2 pc');
const rice = item('rice', 599, 17.99, '5 kg');
const atta = item('atta', 389, 14.99, '10 kg', 'Chakki atta', '20 lb');
const lentils = item('lentils', 149, 3.99, '1 kg');
const onions = item('onion', 39, 0.99, 'kg', 'Red onions', 'lb');
const tomatoes = item('tomato', 29, 1.49, 'kg', 'Tomatoes', 'lb');
const mango = item('mango', 179, 12.99, 'kg', 'Alphonso mangoes', 'box');
const okra = item('okra', 69, 2.49, 'kg', 'Bhindi', 'lb');
const oil = item('oil', 139, 5.99, '1 L', 'Sunflower oil');
const ghee = item('ghee', 339, 9.99, '500 ml');
const nuts = item('nuts', 299, 8.99, '250 g', 'Dry fruits');
const sweets = item('mithai', 449, 15.99, '500 g', 'Mithai box');
const spices = item('spices', 159, 4.49, '200 g', 'Masala blends');
const chana = item('chana', 119, 3.49, '1 kg');
const dairy = item('paneer', 89, 4.99, '200 g', 'Fresh paneer');
const orange = item('citrus', 79, 1.49, 'kg', 'Oranges', 'lb');

export const restaurants = [
  restaurant(
    'dum-biryani',
    'Specials',
    'Dum biryani',
    'Friday special · 12–3 pm',
    'round',
    'Tamarind',
    biryani,
  ),
  restaurant(
    'masala-dosa',
    'Breakfast',
    'Masala dosa',
    'Breakfast · 7–11 am',
    'arch',
    'Saffron',
    dosa,
  ),
  restaurant(
    'daily-menu',
    'Menu boards',
    'Our specials',
    'Dine in or take away',
    'menu',
    'Peacock',
    dosa,
    biryani,
    paneer,
    thali,
  ),
  restaurant(
    'veg-thali',
    'Specials',
    'Veg thali',
    'Weekday lunch · 12–3 pm',
    'split',
    'Leaf',
    thali,
  ),
  restaurant(
    'tiffin-board',
    'Menu boards',
    'Morning tiffins',
    'Served until 11 am',
    'tiles',
    'Coconut',
    idli,
    vada,
    dosa,
  ),
  restaurant(
    'idli',
    'Breakfast',
    'Idli & chutney',
    'Steamed fresh every morning',
    'print',
    'Peacock',
    idli,
  ),
  restaurant(
    'medu-vada',
    'Breakfast',
    'Medu vada',
    'With sambar and chutney',
    'sun',
    'Chilli',
    vada,
  ),
  restaurant(
    'poori',
    'Breakfast',
    'Poori bhaji',
    'Sunday breakfast · 8–11 am',
    'cover',
    'Indigo',
    item('poori', 109, 9.49),
  ),
  restaurant(
    'chole',
    'Specials',
    'Chole bhature',
    'Weekend brunch · 10 am–2 pm',
    'arch',
    'Chilli',
    item('chole', 159, 10.99),
  ),
  restaurant(
    'paneer-curry',
    'Specials',
    'Paneer curry',
    'Rich tomato gravy · Dinner special',
    'round',
    'Coconut',
    paneer,
  ),
  restaurant(
    'butter-chicken',
    'Specials',
    'Butter chicken',
    'Tonight’s chef special',
    'cover',
    'Tamarind',
    item('chicken', 289, 15.99),
  ),
  restaurant(
    'fish-fry',
    'Specials',
    'Coastal fish fry',
    'Catch of the day',
    'print',
    'Indigo',
    item('fish', 299, 16.99),
  ),
  restaurant(
    'kebabs',
    'Specials',
    'Kebab platter',
    'From the tandoor · 6–10 pm',
    'split',
    'Chilli',
    item('kebab', 329, 18.99),
  ),
  restaurant(
    'tikka',
    'Specials',
    'Paneer tikka',
    'Chargrilled with peppers',
    'sun',
    'Peacock',
    item('tikka', 229, 12.99),
  ),
  restaurant(
    'dal',
    'Specials',
    'Dal makhani',
    'Slow cooked · Served with rice',
    'arch',
    'Indigo',
    item('dal', 189, 11.49),
  ),
  restaurant(
    'noodles',
    'Street food',
    'Hakka noodles',
    'Wok tossed · Made to order',
    'split',
    'Saffron',
    item('noodles', 179, 10.99),
  ),
  restaurant(
    'pani-puri',
    'Street food',
    'Pani puri',
    'Chaat hour · 4–6 pm',
    'round',
    'Rose',
    chaat,
  ),
  restaurant(
    'samosa',
    'Street food',
    'Samosas',
    'Crispy potato and pea filling',
    'print',
    'Saffron',
    item('samosa', 49, 4.99, '2 pc'),
  ),
  restaurant(
    'chai-combo',
    'Meal deals',
    'Chai & samosa',
    'Tea break · 3–5 pm',
    'sun',
    'Tamarind',
    item('chai', 69, 5.49, 'combo'),
  ),
  restaurant(
    'family-pack',
    'Meal deals',
    'Family biryani',
    'Serves four · Includes raita',
    'cover',
    'Peacock',
    item('lunch', 849, 47.99, 'pack'),
  ),
  restaurant(
    'buffet',
    'Meal deals',
    'Sunday buffet',
    'Unlimited lunch · 11 am–3 pm',
    'arch',
    'Tamarind',
    item('thali', 499, 19.99, 'person'),
  ),
  restaurant(
    'naan-combo',
    'Meal deals',
    'Naan & curry',
    'Choose paneer or dal makhani',
    'split',
    'Indigo',
    item('naan', 229, 14.99, 'combo'),
  ),
  restaurant(
    'catering',
    'Meal deals',
    'Party catering',
    'From 20 guests · Preorder today',
    'print',
    'Chilli',
    item('thali', 349, 16.99, 'person'),
  ),
  restaurant(
    'dinner-board',
    'Menu boards',
    'Dinner menu',
    'Kitchen open until 10 pm',
    'menu',
    'Tamarind',
    item('chicken', 289, 15.99),
    paneer,
    item('dal', 189, 11.49),
    naan,
  ),
  restaurant(
    'snacks-board',
    'Menu boards',
    'Chaat & chai',
    'Evening bites · 4–7 pm',
    'tiles',
    'Saffron',
    chaat,
    item('samosa', 49, 4.99, '2 pc'),
    chai,
  ),
  restaurant(
    'dessert-board',
    'Menu boards',
    'Sweet endings',
    'Made in house',
    'menu',
    'Rose',
    jamun,
    lassi,
    chai,
  ),
  restaurant(
    'mango-lassi',
    'Sweets & drinks',
    'Mango lassi',
    'Chilled · Blended to order',
    'arch',
    'Leaf',
    lassi,
  ),
  restaurant(
    'gulab-jamun',
    'Sweets & drinks',
    'Gulab jamun',
    'Served warm in cardamom syrup',
    'round',
    'Indigo',
    jamun,
  ),
  restaurant(
    'diwali-mithai',
    'Festivals',
    'Diwali mithai',
    'Gift boxes · Preorder now',
    'sun',
    'Rose',
    sweets,
  ),
  restaurant(
    'eid-feast',
    'Festivals',
    'Eid feast',
    'Biryani, kebabs and dessert',
    'print',
    'Peacock',
    item('kebab', 599, 24.99, 'person'),
  ),
];
export const groceries = [
  grocery(
    'weekly-offers',
    'Weekly flyers',
    'Weekly offers',
    'This weekend only',
    'tiles',
    'Leaf',
    rice,
    lentils,
    orange,
  ),
  grocery(
    'basmati',
    'Staples',
    'Basmati rice',
    'Aged long grain · Weekend offer',
    'split',
    'Leaf',
    rice,
  ),
  grocery(
    'alphonso',
    'Produce',
    'Alphonso mangoes',
    'Mango season is here',
    'round',
    'Saffron',
    mango,
  ),
  grocery(
    'atta',
    'Staples',
    'Chakki atta',
    'Whole wheat · Family pack',
    'print',
    'Chilli',
    atta,
  ),
  grocery(
    'toor-dal',
    'Staples',
    'Toor dal',
    'Stock up this week',
    'arch',
    'Peacock',
    lentils,
  ),
  grocery(
    'chana',
    'Staples',
    'Kabuli chana',
    'Pantry special',
    'sun',
    'Coconut',
    chana,
  ),
  grocery(
    'masala',
    'Staples',
    'Masala blends',
    'A world of flavour',
    'cover',
    'Indigo',
    spices,
  ),
  grocery(
    'sunflower-oil',
    'Staples',
    'Sunflower oil',
    'Kitchen essentials',
    'split',
    'Saffron',
    oil,
  ),
  grocery(
    'ghee',
    'Dairy',
    'Pure ghee',
    'Special offer · While stocks last',
    'arch',
    'Tamarind',
    ghee,
  ),
  grocery(
    'fresh-paneer',
    'Dairy',
    'Fresh paneer',
    'Find it in the dairy aisle',
    'round',
    'Peacock',
    dairy,
  ),
  grocery(
    'dry-fruits',
    'Staples',
    'Dry fruits',
    'Cashews, almonds and pistachios',
    'print',
    'Indigo',
    nuts,
  ),
  grocery(
    'bhindi',
    'Produce',
    'Fresh bhindi',
    'Vegetable of the day',
    'sun',
    'Leaf',
    okra,
  ),
  grocery(
    'tomatoes',
    'Produce',
    'Ripe tomatoes',
    'Farm fresh · Today only',
    'cover',
    'Chilli',
    tomatoes,
  ),
  grocery(
    'onions',
    'Produce',
    'Red onions',
    'Midweek savings',
    'round',
    'Rose',
    onions,
  ),
  grocery(
    'green-chillies',
    'Produce',
    'Green chillies',
    'Fresh arrivals',
    'print',
    'Leaf',
    item('chilli', 19, 0.99, '100 g', 'Green chillies', 'bag'),
  ),
  grocery(
    'coriander',
    'Produce',
    'Coriander',
    'Pick up a fresh bunch',
    'split',
    'Peacock',
    item('coriander', 15, 0.69, 'bunch'),
  ),
  grocery(
    'brinjal',
    'Produce',
    'Baby brinjal',
    'Seasonal favourite',
    'arch',
    'Indigo',
    item('eggplant', 69, 1.99, 'kg', 'Baby brinjal', 'lb'),
  ),
  grocery(
    'coconut',
    'Produce',
    'Coconuts',
    'Fresh delivery today',
    'round',
    'Coconut',
    item('coconut', 39, 2.49, 'each'),
  ),
  grocery(
    'bananas',
    'Produce',
    'Bananas',
    'Family value pack',
    'sun',
    'Saffron',
    item('banana', 59, 3.49, 'dozen'),
  ),
  grocery(
    'oranges',
    'Produce',
    'Juicy oranges',
    'Citrus special',
    'split',
    'Chilli',
    orange,
  ),
  grocery(
    'produce-board',
    'Weekly flyers',
    'Sabzi specials',
    'Fresh picks · Today only',
    'tiles',
    'Peacock',
    okra,
    onions,
    tomatoes,
  ),
  grocery(
    'fruit-board',
    'Weekly flyers',
    'Fruit market',
    'This week’s best buys',
    'tiles',
    'Saffron',
    mango,
    orange,
    item('banana', 59, 3.49, 'dozen'),
  ),
  grocery(
    'staples-board',
    'Weekly flyers',
    'Pantry deals',
    'Stock up for the month',
    'menu',
    'Indigo',
    atta,
    rice,
    lentils,
    chana,
  ),
  grocery(
    'kitchen-board',
    'Weekly flyers',
    'Kitchen essentials',
    'Prices valid through Sunday',
    'tiles',
    'Coconut',
    oil,
    ghee,
    spices,
  ),
  grocery(
    'dairy-board',
    'Weekly flyers',
    'Dairy deals',
    'From the chilled aisle',
    'tiles',
    'Rose',
    dairy,
    ghee,
  ),
  grocery(
    'bulk-rice',
    'Staples',
    'Bulk rice deal',
    'Two 5 kg bags · While stocks last',
    'cover',
    'Tamarind',
    item('rice', 1049, 31.99, 'pair'),
  ),
  grocery(
    'diwali-gifts',
    'Festivals',
    'Diwali gifting',
    'Festive treats for everyone',
    'tiles',
    'Tamarind',
    sweets,
    nuts,
    ghee,
  ),
  grocery(
    'pongal',
    'Festivals',
    'Pongal picks',
    'Celebrate the harvest',
    'tiles',
    'Chilli',
    rice,
    ghee,
    item('coconut', 39, 2.49, 'each'),
  ),
  grocery(
    'onam',
    'Festivals',
    'Onam favourites',
    'Get ready for the sadya',
    'menu',
    'Leaf',
    item('banana', 59, 3.49, 'dozen'),
    item('coconut', 39, 2.49, 'each'),
    rice,
    okra,
  ),
  grocery(
    'holi',
    'Festivals',
    'Holi sweets',
    'Share a box this Holi',
    'sun',
    'Rose',
    sweets,
  ),
];

export const catalog = restaurants.flatMap((entry, index) => [
  entry,
  groceries[index],
]);
export function startFlyer(
  template: Template,
  brand: string,
  currency: Currency,
): Flyer {
  return {
    ...template,
    brand,
    currency,
    format: 'TV',
    items: template.items.map((row) => ({
      ...row,
      prices: { ...row.prices },
      units: { ...row.units },
    })),
  };
}

export function price(item: Item, currency: Currency) {
  const amount = item.prices[currency];
  const unit = item.units[currency].trim();
  const value =
    currency === 'USD' ? Number(amount).toFixed(2) : String(Number(amount));
  return (
    (currency === 'INR' ? '₹' : '$') +
    (validPrice(amount) ? value : '—') +
    (unit ? ' / ' + unit : '')
  );
}
export function validPrice(value: string) {
  return /^\d{1,6}(?:\.\d{1,2})?$/.test(value) && Number(value) > 0;
}
export function validate(flyer: Flyer) {
  if (!flyer.title.trim()) return 'Enter a flyer title.';
  if (flyer.items.some((row) => !row.name.trim()) && flyer.items.length > 1)
    return 'Enter a name for every item.';
  if (flyer.items.some((row) => !validPrice(row.prices[flyer.currency])))
    return 'Use a positive price with up to six digits and two decimal places.';
  return '';
}
