type Offer = [string, number, number, string?];
type Slot = [label: string, time: string, photo: string, title: string, tint: string, ...items: Offer[]];
export const catalog: { first: number; slots: Slot[] }[] = [
  {
    first: 1,
    slots: [
      [
        'Breakfast',
        '7 am – 11 am',
        'breakfast',
        'Breakfast',
        '#854120',
        ['Masala dosa', 8, 99],
        ['Idli vada', 6, 79],
        ['Filter coffee', 3, 49],
      ],
      [
        'Lunch',
        '11 am – 4 pm',
        'lunch',
        'Lunch menu',
        '#134333',
        ['Dum biryani', 14, 299],
        ['Veg thali', 11, 199],
        ['Mango lassi', 5, 89],
      ],
      [
        'Dinner',
        '4 pm – 10 pm',
        'dinner',
        'Dinner menu',
        '#772e24',
        ['Butter paneer', 15, 249],
        ['Dal makhani', 13, 219],
        ['Butter naan', 4, 59],
      ],
    ],
  },
  {
    first: 0,
    slots: [
      [
        'Morning',
        '7 am – 11 am',
        'latte',
        'Coffee bar',
        '#603521',
        ['Café latte', 4.5, 149],
        ['Flat white', 4, 139],
        ['Espresso', 3, 99],
      ],
      [
        'Lunch',
        '11 am – 3 pm',
        'panini',
        'Lunch menu',
        '#3a4b2c',
        ['Caprese panini', 9, 249],
        ['Tomato soup', 6, 129],
        ['Iced tea', 3.5, 89],
      ],
      [
        'Afternoon',
        '3 pm – 6 pm',
        'pastries',
        'Bakery',
        '#7f4027',
        ['Croissant', 3.5, 99],
        ['Banana bread', 4, 119],
        ['Cinnamon roll', 4.5, 139],
      ],
    ],
  },
  {
    first: 0,
    slots: [
      [
        'Citrus',
        'Mon – Tue',
        'citrus',
        'Citrus sale',
        '#215334',
        ['Oranges', 1.49, 89, 'weight'],
        ['Lemons', 0.59, 8, 'each'],
        ['Limes', 0.39, 6, 'each'],
      ],
      [
        'Berries',
        'Wed – Fri',
        'berries',
        'Berry picks',
        '#752034',
        ['Strawberries', 3.49, 149, 'pack'],
        ['Blueberries', 4.99, 299, 'pack'],
        ['Raspberries', 3.99, 249, 'pack'],
      ],
      [
        'Weekend',
        'Sat – Sun',
        'avocados',
        'Weekend deals',
        '#4d5b22',
        ['Avocados', 1.29, 99, 'each'],
        ['Tomatoes', 1.99, 59, 'weight'],
        ['Cucumbers', 0.99, 29, 'each'],
      ],
    ],
  },
];
export function amount(row: Offer, rupee: boolean) {
  const unit = row[3] === 'weight' ? (rupee ? 'kg' : 'lb') : row[3];
  const base = rupee ? '₹' + row[2] : '$' + row[1].toFixed(Number.isInteger(row[1]) ? 0 : 2);
  return base + (unit ? ' / ' + unit : '');
}
