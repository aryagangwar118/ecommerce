import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = new Database(path.join(__dirname, 'commerce.db'));

db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    price REAL NOT NULL,
    rating REAL NOT NULL,
    inventory INTEGER NOT NULL,
    image TEXT NOT NULL,
    description TEXT NOT NULL,
    featured INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'customer',
    phone TEXT,
    address TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS carts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS cart_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cart_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(cart_id, product_id),
    FOREIGN KEY (cart_id) REFERENCES carts(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    address TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT UNIQUE,
    user_id INTEGER,
    customer_id INTEGER NOT NULL,
    customer_name TEXT,
    customer_email TEXT,
    customer_address TEXT,
    payment_method TEXT DEFAULT 'COD',
    subtotal REAL NOT NULL,
    shipping REAL NOT NULL,
    tax REAL NOT NULL,
    discount REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (customer_id) REFERENCES customers(id)
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price REAL NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  CREATE TABLE IF NOT EXISTS wishlist_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    watched_price REAL NOT NULL,
    watched_inventory INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, product_id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  CREATE TABLE IF NOT EXISTS coupons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    value REAL NOT NULL,
    min_subtotal REAL NOT NULL DEFAULT 0,
    max_discount REAL,
    expires_at TEXT,
    usage_limit INTEGER,
    used_count INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    order_id INTEGER NOT NULL,
    rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, product_id, order_id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (product_id) REFERENCES products(id),
    FOREIGN KEY (order_id) REFERENCES orders(id)
  );

  CREATE TABLE IF NOT EXISTS product_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
  );
`);

const ensureColumn = (table, column, definition) => {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((item) => item.name);
  if (!columns.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  }
};

const productColumns = db.prepare('PRAGMA table_info(products)').all().map((column) => column.name);
if (!productColumns.includes('compare_at')) {
  db.exec('ALTER TABLE products ADD COLUMN compare_at REAL');
}

ensureColumn('orders', 'order_number', 'order_number TEXT');
ensureColumn('orders', 'user_id', 'user_id INTEGER');
ensureColumn('orders', 'customer_name', 'customer_name TEXT');
ensureColumn('orders', 'customer_email', 'customer_email TEXT');
ensureColumn('orders', 'customer_address', 'customer_address TEXT');
ensureColumn('orders', 'payment_method', "payment_method TEXT DEFAULT 'COD'");
ensureColumn('orders', 'discount', 'discount REAL NOT NULL DEFAULT 0');
ensureColumn('orders', 'updated_at', 'updated_at TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_order_number ON orders(order_number)');

const productCount = db.prepare('SELECT COUNT(*) as count FROM products').get().count;

const insertProduct = db.prepare(`
    INSERT INTO products (name, category, price, rating, inventory, image, description, featured, compare_at)
    VALUES (@name, @category, @price, @rating, @inventory, @image, @description, @featured, @compare_at)
  `);

const products = [
    {
      name: 'AeroFlex Running Shoes',
      category: 'Footwear',
      price: 129,
      rating: 4.8,
      inventory: 32,
      image: 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=900&q=80',
      description: 'Responsive everyday trainers with breathable knit and durable street grip.',
      featured: 1,
      compare_at: 159
    },
    {
      name: 'Studio Pro Headphones',
      category: 'Electronics',
      price: 249,
      rating: 4.7,
      inventory: 18,
      image: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=900&q=80',
      description: 'Wireless over-ear headphones with rich sound and active noise control.',
      featured: 1,
      compare_at: 299
    },
    {
      name: 'Terra Ceramic Mug Set',
      category: 'Home',
      price: 42,
      rating: 4.6,
      inventory: 44,
      image: 'https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=900&q=80',
      description: 'Four hand-glazed mugs with warm matte finishes for daily coffee rituals.',
      featured: 0,
      compare_at: null
    },
    {
      name: 'Nomad Weekender Bag',
      category: 'Travel',
      price: 178,
      rating: 4.9,
      inventory: 11,
      image: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=900&q=80',
      description: 'Water-resistant canvas carryall with laptop sleeve and shoe compartment.',
      featured: 1
    },
    {
      name: 'Botanical Desk Lamp',
      category: 'Home',
      price: 86,
      rating: 4.5,
      inventory: 27,
      image: 'https://images.unsplash.com/photo-1507473885765-e6ed057f782c?auto=format&fit=crop&w=900&q=80',
      description: 'Compact adjustable lamp with dimmable warm light and brushed metal base.',
      featured: 0
    },
    {
      name: 'Summit Smart Bottle',
      category: 'Fitness',
      price: 64,
      rating: 4.4,
      inventory: 39,
      image: 'https://images.unsplash.com/photo-1523362628745-0c100150b504?auto=format&fit=crop&w=900&q=80',
      description: 'Insulated bottle with hydration reminders and a stainless interior.',
      featured: 0
    },
    {
      name: 'PixelNest Mini Projector',
      category: 'Electronics',
      price: 319,
      rating: 4.7,
      inventory: 14,
      image: 'https://images.unsplash.com/photo-1601944179066-29786cb9d32a?auto=format&fit=crop&w=900&q=80',
      description: 'Portable 1080p projector with auto-focus, rich speakers, and app casting.',
      featured: 1
    },
    {
      name: 'LumaCharge Desk Dock',
      category: 'Electronics',
      price: 96,
      rating: 4.5,
      inventory: 25,
      image: 'https://images.unsplash.com/photo-1618577608401-2f55e2f0c2b3?auto=format&fit=crop&w=900&q=80',
      description: 'Magnetic charging stand with cable management and three-device support.',
      featured: 0
    },
    {
      name: 'CloudSoft Lounge Hoodie',
      category: 'Apparel',
      price: 74,
      rating: 4.8,
      inventory: 41,
      image: 'https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=900&q=80',
      description: 'Midweight fleece hoodie with a structured hood and soft brushed interior.',
      featured: 1
    },
    {
      name: 'Atlas Utility Jacket',
      category: 'Apparel',
      price: 148,
      rating: 4.6,
      inventory: 17,
      image: 'https://images.unsplash.com/photo-1520975954732-35dd22299614?auto=format&fit=crop&w=900&q=80',
      description: 'Weather-ready field jacket with hidden pockets and breathable lining.',
      featured: 0
    },
    {
      name: 'PulseCore Yoga Mat',
      category: 'Fitness',
      price: 88,
      rating: 4.7,
      inventory: 33,
      image: 'https://images.unsplash.com/photo-1592432678016-e910b452f9a2?auto=format&fit=crop&w=900&q=80',
      description: 'High-grip natural rubber mat with alignment marks and firm cushioning.',
      featured: 0
    },
    {
      name: 'Orbit Resistance Kit',
      category: 'Fitness',
      price: 58,
      rating: 4.3,
      inventory: 52,
      image: 'https://images.unsplash.com/photo-1599058917212-d750089bc07e?auto=format&fit=crop&w=900&q=80',
      description: 'Stackable bands, door anchor, handles, and travel pouch for full-body work.',
      featured: 0
    },
    {
      name: 'Breeze Linen Sheet Set',
      category: 'Home',
      price: 156,
      rating: 4.9,
      inventory: 16,
      image: 'https://images.unsplash.com/photo-1616627561950-9f746e330187?auto=format&fit=crop&w=900&q=80',
      description: 'Stonewashed linen bedding that softens over time and sleeps cool.',
      featured: 1
    },
    {
      name: 'Cedar Aroma Diffuser',
      category: 'Home',
      price: 69,
      rating: 4.4,
      inventory: 29,
      image: 'https://images.unsplash.com/photo-1602928321679-560bb453f190?auto=format&fit=crop&w=900&q=80',
      description: 'Ceramic ultrasonic diffuser with timer modes and a subtle night glow.',
      featured: 0
    },
    {
      name: 'TrailLite Packing Cubes',
      category: 'Travel',
      price: 39,
      rating: 4.6,
      inventory: 61,
      image: 'https://images.unsplash.com/photo-1581553680321-4fffae59fccd?auto=format&fit=crop&w=900&q=80',
      description: 'Compression travel organizers with mesh windows and labeled sizes.',
      featured: 0
    },
    {
      name: 'MetroPass Sling Pack',
      category: 'Travel',
      price: 92,
      rating: 4.5,
      inventory: 22,
      image: 'https://images.unsplash.com/photo-1590874103328-eac38a683ce7?auto=format&fit=crop&w=900&q=80',
      description: 'Compact crossbody pack with RFID pocket and quick-access phone sleeve.',
      featured: 0
    },
    {
      name: 'Stride Knit Trainers',
      category: 'Footwear',
      price: 118,
      rating: 4.5,
      inventory: 30,
      image: 'https://images.unsplash.com/photo-1608231387042-66d1773070a5?auto=format&fit=crop&w=900&q=80',
      description: 'Slip-on knit sneakers with recycled yarn upper and cushioned sole.',
      featured: 0
    },
    {
      name: 'MossGrip Hiking Boots',
      category: 'Footwear',
      price: 164,
      rating: 4.7,
      inventory: 19,
      image: 'https://images.unsplash.com/photo-1520639888713-7851133b1ed0?auto=format&fit=crop&w=900&q=80',
      description: 'Waterproof trail boots with ankle support and aggressive tread.',
      featured: 0
    },
    {
      name: 'EchoBrew Smart Coffee Maker',
      category: 'Kitchen',
      price: 132,
      rating: 4.8,
      inventory: 24,
      image: 'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?auto=format&fit=crop&w=900&q=80',
      description: 'Programmable brewer with app schedules, bloom control, and insulated carafe.',
      featured: 1
    },
    {
      name: 'FrostPeak Air Fryer',
      category: 'Kitchen',
      price: 119,
      rating: 4.6,
      inventory: 28,
      image: 'https://images.unsplash.com/photo-1585515320310-259814833e62?auto=format&fit=crop&w=900&q=80',
      description: 'Compact convection fryer with preset menus and dishwasher-safe basket.',
      featured: 0
    },
    {
      name: 'NovaTab Sketch Tablet',
      category: 'Electronics',
      price: 289,
      rating: 4.7,
      inventory: 13,
      image: 'https://images.unsplash.com/photo-1589739900243-4b52cd9b104e?auto=format&fit=crop&w=900&q=80',
      description: 'Pressure-sensitive drawing tablet for notes, illustration, and design work.',
      featured: 1
    },
    {
      name: 'GlowFrame Makeup Mirror',
      category: 'Beauty',
      price: 79,
      rating: 4.5,
      inventory: 36,
      image: 'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?auto=format&fit=crop&w=900&q=80',
      description: 'Adjustable LED vanity mirror with magnification and color temperature modes.',
      featured: 0
    },
    {
      name: 'CalmNest Sleep Mask',
      category: 'Beauty',
      price: 34,
      rating: 4.4,
      inventory: 57,
      image: 'https://images.unsplash.com/photo-1515377905703-c4788e51af15?auto=format&fit=crop&w=900&q=80',
      description: 'Contoured silk sleep mask with cooling insert and blackout fit.',
      featured: 0
    },
    {
      name: 'ForgeCast Iron Skillet',
      category: 'Kitchen',
      price: 54,
      rating: 4.9,
      inventory: 31,
      image: 'https://images.unsplash.com/photo-1556911220-bff31c812dba?auto=format&fit=crop&w=900&q=80',
      description: 'Pre-seasoned skillet with pour spouts and a smooth cooking surface.',
      featured: 1
    },
    {
      name: 'SnapTrail Action Camera',
      category: 'Electronics',
      price: 229,
      rating: 4.6,
      inventory: 20,
      image: 'https://images.unsplash.com/photo-1516035069371-29a1b244cc32?auto=format&fit=crop&w=900&q=80',
      description: 'Pocket 4K camera with stabilization, waterproof shell, and mount kit.',
      featured: 0
    },
    {
      name: 'UrbanLeaf Plant Starter Kit',
      category: 'Home',
      price: 48,
      rating: 4.3,
      inventory: 45,
      image: 'https://images.unsplash.com/photo-1485955900006-10f4d324d411?auto=format&fit=crop&w=900&q=80',
      description: 'Self-watering herb planter with seed pods, soil discs, and care markers.',
      featured: 0
    },
    {
      name: 'VoltRun Smart Treadmill',
      category: 'Fitness',
      price: 699,
      rating: 4.7,
      inventory: 8,
      image: 'https://images.unsplash.com/photo-1576678927484-cc907957088c?auto=format&fit=crop&w=900&q=80',
      description: 'Foldable connected treadmill with guided workouts and incline presets.',
      featured: 1
    },
    {
      name: 'MistWave Humidifier',
      category: 'Home',
      price: 72,
      rating: 4.5,
      inventory: 34,
      image: 'https://images.unsplash.com/photo-1585771724684-38269d6639fd?auto=format&fit=crop&w=900&q=80',
      description: 'Quiet cool-mist humidifier with auto shutoff and easy top-fill tank.',
      featured: 0
    },
    {
      name: 'ArcLite Monitor Bar',
      category: 'Electronics',
      price: 89,
      rating: 4.6,
      inventory: 26,
      image: 'https://images.unsplash.com/photo-1527443224154-c4a3942d3acf?auto=format&fit=crop&w=900&q=80',
      description: 'USB-C screen light with glare-free illumination and touch dimming.',
      featured: 0
    },
    {
      name: 'SolaBeam Outdoor Lantern',
      category: 'Travel',
      price: 46,
      rating: 4.4,
      inventory: 49,
      image: 'https://images.unsplash.com/photo-1504280390367-361c6d9f38f4?auto=format&fit=crop&w=900&q=80',
      description: 'Solar camping lantern with power bank output and warm ambient modes.',
      featured: 0
    },
    {
      name: 'PureBloom Face Serum',
      category: 'Beauty',
      price: 38,
      rating: 4.6,
      inventory: 62,
      image: 'https://images.unsplash.com/photo-1620916566398-39f1143ab7be?auto=format&fit=crop&w=900&q=80',
      description: 'Lightweight vitamin serum for daily hydration and a smoother glow.',
      featured: 0
    },
    {
      name: 'ChefMate Knife Trio',
      category: 'Kitchen',
      price: 104,
      rating: 4.8,
      inventory: 21,
      image: 'https://images.unsplash.com/photo-1593618998160-e34014e67546?auto=format&fit=crop&w=900&q=80',
      description: 'Three essential stainless knives with balanced handles and storage guards.',
      featured: 1
    },
    {
      name: 'FlexCarry Laptop Tote',
      category: 'Apparel',
      price: 126,
      rating: 4.5,
      inventory: 18,
      image: 'https://images.unsplash.com/photo-1594223274512-ad4803739b7c?auto=format&fit=crop&w=900&q=80',
      description: 'Structured work tote with padded laptop section and water-resistant finish.',
      featured: 0
    },
    {
      name: 'TrailForge Trekking Poles',
      category: 'Travel',
      price: 83,
      rating: 4.7,
      inventory: 37,
      image: 'https://images.unsplash.com/photo-1551632811-561732d1e306?auto=format&fit=crop&w=900&q=80',
      description: 'Collapsible aluminum poles with cork grips and terrain-ready tips.',
      featured: 0
    },
    {
      name: 'AirWeave Performance Socks',
      category: 'Footwear',
      price: 24,
      rating: 4.4,
      inventory: 80,
      image: 'https://images.unsplash.com/photo-1586350977771-b3b0abd50c82?auto=format&fit=crop&w=900&q=80',
      description: 'Breathable cushioned socks with arch support for training and travel.',
      featured: 0
    },
    {
      name: 'ZenStone Bath Towel Set',
      category: 'Home',
      price: 68,
      rating: 4.5,
      inventory: 42,
      image: 'https://images.unsplash.com/photo-1600369672770-985fd30004eb?auto=format&fit=crop&w=900&q=80',
      description: 'Plush cotton towel bundle with quick-dry loops and spa-weight texture.',
      featured: 0
    }
  ];

const seed = db.transaction((items) => {
  const exists = db.prepare('SELECT id FROM products WHERE name = ?');
  items.forEach((item) => {
    if (!exists.get(item.name)) {
      insertProduct.run({ ...item, compare_at: item.compare_at ?? null });
    }
  });
});

if (productCount === 0) {
  seed(products);
} else {
  seed(products.slice(6));
}

const applyPriceDrops = db.transaction((updates) => {
  const update = db.prepare('UPDATE products SET compare_at = ? WHERE name = ? AND (compare_at IS NULL OR compare_at <= price)');
  updates.forEach((item) => update.run(item.compareAt, item.name));
});

applyPriceDrops([
  { name: 'AeroFlex Running Shoes', compareAt: 159 },
  { name: 'Studio Pro Headphones', compareAt: 299 },
  { name: 'Nomad Weekender Bag', compareAt: 219 },
  { name: 'EchoBrew Smart Coffee Maker', compareAt: 164 },
  { name: 'VoltRun Smart Treadmill', compareAt: 799 },
  { name: 'ChefMate Knife Trio', compareAt: 129 },
  { name: 'PureBloom Face Serum', compareAt: 52 },
  { name: 'ArcLite Monitor Bar', compareAt: 109 }
]);

const hashPassword = (password, salt = crypto.randomBytes(16).toString('hex')) => {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
};

const adminEmail = 'admin@commercehub.local';
const adminExists = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
if (!adminExists) {
  db.prepare(`
    INSERT INTO users (name, email, password_hash, role, phone, address)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run('Store Admin', adminEmail, hashPassword('admin123'), 'admin', '9999999999', 'Commerce Hub HQ');
}

const seedCoupons = db.transaction((items) => {
  const insert = db.prepare(`
    INSERT INTO coupons (code, type, value, min_subtotal, max_discount, expires_at, usage_limit, active)
    VALUES (@code, @type, @value, @min_subtotal, @max_discount, @expires_at, @usage_limit, @active)
    ON CONFLICT(code) DO NOTHING
  `);
  items.forEach((item) => insert.run(item));
});

seedCoupons([
  { code: 'SAVE10', type: 'percent', value: 10, min_subtotal: 0, max_discount: 35, expires_at: null, usage_limit: 500, active: 1 },
  { code: 'FREESHIP', type: 'shipping', value: 100, min_subtotal: 0, max_discount: null, expires_at: null, usage_limit: 500, active: 1 },
  { code: 'NEWUSER', type: 'fixed', value: 20, min_subtotal: 50, max_discount: null, expires_at: null, usage_limit: 500, active: 1 },
  { code: 'SUPER150', type: 'fixed', value: 25, min_subtotal: 150, max_discount: null, expires_at: null, usage_limit: 500, active: 1 }
]);

export default db;
