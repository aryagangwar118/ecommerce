import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import db from './db.js';

const app = express();
const PORT = process.env.PORT || 4000;
const TOKEN_SECRET = process.env.TOKEN_SECRET || 'commerce-hub-local-secret';
const ORDER_STATUSES = ['Pending', 'Processing', 'Packed', 'Shipped', 'Out for Delivery', 'Delivered', 'Cancelled'];

app.use(cors());
app.use(express.json());

const money = (value) => Number(Number(value || 0).toFixed(2));
const toProduct = (row) => ({ ...row, compareAt: row.compare_at, featured: Boolean(row.featured) });
const publicUser = (user) => user && ({ id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone, address: user.address });

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), candidate);
}

function signToken(user) {
  const payload = Buffer.from(JSON.stringify({ id: user.id, role: user.role, exp: Date.now() + 1000 * 60 * 60 * 24 * 7 })).toString('base64url');
  const signature = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function readToken(token) {
  const [payload, signature] = String(token || '').split('.');
  if (!payload || !signature) return null;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (Date.now() > data.exp) return null;
  return data;
}

function requireAuth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  const session = readToken(token);
  if (!session) return res.status(401).json({ message: 'Authentication required.' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.id);
  if (!user) return res.status(401).json({ message: 'Invalid session.' });
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ message: 'Admin access required.' });
  next();
}

function getOrCreateCart(userId) {
  let cart = db.prepare('SELECT * FROM carts WHERE user_id = ?').get(userId);
  if (!cart) {
    const id = db.prepare('INSERT INTO carts (user_id) VALUES (?)').run(userId).lastInsertRowid;
    cart = db.prepare('SELECT * FROM carts WHERE id = ?').get(id);
  }
  return cart;
}

function getCart(userId) {
  const cart = getOrCreateCart(userId);
  const items = db.prepare(`
    SELECT cart_items.product_id, cart_items.quantity, products.*
    FROM cart_items
    JOIN products ON products.id = cart_items.product_id
    WHERE cart_items.cart_id = ?
    ORDER BY cart_items.created_at DESC
  `).all(cart.id).map((row) => ({ product: toProduct(row), quantity: row.quantity }));
  const subtotal = money(items.reduce((sum, item) => sum + item.product.price * item.quantity, 0));
  const shipping = subtotal > 150 || subtotal === 0 ? 0 : 12;
  const tax = money(subtotal * 0.0825);
  return { id: cart.id, items, subtotal, shipping, tax, total: money(subtotal + shipping + tax) };
}

function orderDetails(orderId) {
  const order = db.prepare(`
    SELECT orders.*, users.name as user_name, users.email as user_email
    FROM orders
    LEFT JOIN users ON users.id = orders.user_id
    WHERE orders.id = ?
  `).get(orderId);
  if (!order) return null;
  const items = db.prepare(`
    SELECT order_items.*, products.name, products.image, products.category
    FROM order_items
    JOIN products ON products.id = order_items.product_id
    WHERE order_items.order_id = ?
  `).all(orderId);
  return { ...order, items };
}

function discountForCoupon(code, subtotal) {
  if (!code) return { coupon: null, discount: 0, freeShipping: false };
  const coupon = db.prepare('SELECT * FROM coupons WHERE code = ? AND active = 1').get(String(code).trim().toUpperCase());
  if (!coupon) throw new Error('Invalid coupon code.');
  if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) throw new Error('Coupon has expired.');
  if (coupon.usage_limit && coupon.used_count >= coupon.usage_limit) throw new Error('Coupon usage limit reached.');
  if (subtotal < coupon.min_subtotal) throw new Error(`Coupon requires subtotal of at least ${coupon.min_subtotal}.`);
  if (coupon.type === 'shipping') return { coupon, discount: 0, freeShipping: true };
  if (coupon.type === 'fixed') return { coupon, discount: money(coupon.value), freeShipping: false };
  const rawDiscount = money(subtotal * (coupon.value / 100));
  return { coupon, discount: money(coupon.max_discount ? Math.min(rawDiscount, coupon.max_discount) : rawDiscount), freeShipping: false };
}

function createNotification(userId, productId, type, title, body) {
  const duplicate = db.prepare(`
    SELECT id FROM notifications
    WHERE user_id = ? AND product_id IS ? AND type = ? AND body = ? AND read = 0
  `).get(userId, productId ?? null, type, body);
  if (!duplicate) {
    db.prepare('INSERT INTO notifications (user_id, product_id, type, title, body) VALUES (?, ?, ?, ?, ?)')
      .run(userId, productId ?? null, type, title, body);
  }
}

function refreshWishlistAlerts(userId) {
  const watched = db.prepare(`
    SELECT wishlist_items.*, products.name, products.price, products.inventory
    FROM wishlist_items
    JOIN products ON products.id = wishlist_items.product_id
    WHERE wishlist_items.user_id = ?
  `).all(userId);
  const update = db.prepare('UPDATE wishlist_items SET watched_price = ?, watched_inventory = ? WHERE id = ?');
  watched.forEach((item) => {
    if (item.price < item.watched_price) {
      createNotification(userId, item.product_id, 'price_drop', 'Price Drop Alert', `${item.name} dropped from ${money(item.watched_price)} to ${money(item.price)}.`);
    }
    if (item.watched_inventory === 0 && item.inventory > 0) {
      createNotification(userId, item.product_id, 'back_in_stock', 'Back In Stock', `${item.name} is available again.`);
    }
    update.run(item.price, item.inventory, item.id);
  });
}

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'commerce-hub-api' }));

app.post('/api/auth/register', (req, res) => {
  const { name, email, password, phone, address } = req.body;
  if (!name || !email || !password || !address) return res.status(400).json({ message: 'Name, email, password, and address are required.' });
  if (password.length < 6) return res.status(400).json({ message: 'Password must be at least 6 characters.' });
  const normalizedEmail = String(email).trim().toLowerCase();
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (exists) return res.status(409).json({ message: 'An account already exists for this email.' });
  const id = db.prepare(`
    INSERT INTO users (name, email, password_hash, role, phone, address)
    VALUES (?, ?, ?, 'customer', ?, ?)
  `).run(name, normalizedEmail, hashPassword(password), phone || '', address).lastInsertRowid;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  getOrCreateCart(id);
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ message: 'Email and password are required.' });
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
  if (!user || !verifyPassword(password, user.password_hash)) return res.status(401).json({ message: 'Invalid email or password.' });
  getOrCreateCart(user.id);
  res.json({ token: signToken(user), user: publicUser(user) });
});

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

app.get('/api/products', (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const category = String(req.query.category || 'All');
  const products = db.prepare('SELECT * FROM products ORDER BY featured DESC, rating DESC').all()
    .filter((product) => category === 'All' || product.category === category)
    .filter((product) => !search || `${product.name} ${product.description}`.toLowerCase().includes(search))
    .map(toProduct);
  res.json(products);
});

app.post('/api/products/:id/view', requireAuth, (req, res) => {
  const productId = Number(req.params.id);
  if (!Number.isInteger(productId)) return res.status(400).json({ message: 'Invalid product id.' });
  db.prepare('INSERT INTO product_views (user_id, product_id) VALUES (?, ?)').run(req.user.id, productId);
  res.json({ ok: true });
});

app.get('/api/categories', (_req, res) => {
  const rows = db.prepare('SELECT DISTINCT category FROM products ORDER BY category').all();
  res.json(['All', ...rows.map((row) => row.category)]);
});

app.get('/api/cart', requireAuth, (req, res) => res.json(getCart(req.user.id)));

app.get('/api/recommendations', requireAuth, (req, res) => {
  const categories = db.prepare(`
    SELECT category, COUNT(*) as score FROM (
      SELECT products.category FROM cart_items
      JOIN carts ON carts.id = cart_items.cart_id
      JOIN products ON products.id = cart_items.product_id
      WHERE carts.user_id = ?
      UNION ALL
      SELECT products.category FROM wishlist_items
      JOIN products ON products.id = wishlist_items.product_id
      WHERE wishlist_items.user_id = ?
      UNION ALL
      SELECT products.category FROM order_items
      JOIN orders ON orders.id = order_items.order_id
      JOIN products ON products.id = order_items.product_id
      WHERE orders.user_id = ?
      UNION ALL
      SELECT products.category FROM product_views
      JOIN products ON products.id = product_views.product_id
      WHERE product_views.user_id = ?
    ) GROUP BY category ORDER BY score DESC
  `).all(req.user.id, req.user.id, req.user.id, req.user.id);
  const categoryScores = new Map(categories.map((item) => [item.category, item.score]));
  const purchased = new Set(db.prepare('SELECT product_id FROM order_items JOIN orders ON orders.id = order_items.order_id WHERE orders.user_id = ?').all(req.user.id).map((item) => item.product_id));
  const products = db.prepare('SELECT * FROM products WHERE inventory > 0').all()
    .map(toProduct)
    .filter((product) => !purchased.has(product.id))
    .map((product) => ({ ...product, recScore: (categoryScores.get(product.category) || 0) * 3 + product.rating + (product.featured ? 1 : 0) }))
    .sort((a, b) => b.recScore - a.recScore)
    .slice(0, 6);
  res.json(products);
});

app.get('/api/wishlist', requireAuth, (req, res) => {
  refreshWishlistAlerts(req.user.id);
  const items = db.prepare(`
    SELECT products.*, wishlist_items.created_at
    FROM wishlist_items
    JOIN products ON products.id = wishlist_items.product_id
    WHERE wishlist_items.user_id = ?
    ORDER BY wishlist_items.created_at DESC
  `).all(req.user.id).map(toProduct);
  res.json(items);
});

app.post('/api/wishlist/:productId', requireAuth, (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(req.params.productId));
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  db.prepare(`
    INSERT INTO wishlist_items (user_id, product_id, watched_price, watched_inventory)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, product_id) DO NOTHING
  `).run(req.user.id, product.id, product.price, product.inventory);
  res.status(201).json({ ok: true });
});

app.delete('/api/wishlist/:productId', requireAuth, (req, res) => {
  db.prepare('DELETE FROM wishlist_items WHERE user_id = ? AND product_id = ?').run(req.user.id, Number(req.params.productId));
  res.json({ ok: true });
});

app.get('/api/wishlist/share/:userId', (req, res) => {
  const userId = Number(req.params.userId);
  const items = db.prepare(`
    SELECT products.* FROM wishlist_items
    JOIN products ON products.id = wishlist_items.product_id
    WHERE wishlist_items.user_id = ?
  `).all(userId).map(toProduct);
  res.json(items);
});

app.get('/api/notifications', requireAuth, (req, res) => {
  refreshWishlistAlerts(req.user.id);
  res.json(db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 20').all(req.user.id));
});

app.patch('/api/notifications/read', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
});

app.post('/api/cart/items', requireAuth, (req, res) => {
  const productId = Number(req.body.productId);
  const quantity = Number(req.body.quantity || 1);
  if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity < 1) return res.status(400).json({ message: 'Invalid cart item.' });
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  if (product.inventory < quantity) return res.status(400).json({ message: 'Requested quantity is not available.' });
  const cart = getOrCreateCart(req.user.id);
  db.prepare(`
    INSERT INTO cart_items (cart_id, product_id, quantity)
    VALUES (?, ?, ?)
    ON CONFLICT(cart_id, product_id) DO UPDATE SET quantity = MIN(quantity + excluded.quantity, ?), updated_at = CURRENT_TIMESTAMP
  `).run(cart.id, productId, quantity, product.inventory);
  res.json(getCart(req.user.id));
});

app.patch('/api/cart/items/:productId', requireAuth, (req, res) => {
  const productId = Number(req.params.productId);
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity < 0) return res.status(400).json({ message: 'Invalid quantity.' });
  const cart = getOrCreateCart(req.user.id);
  if (quantity === 0) db.prepare('DELETE FROM cart_items WHERE cart_id = ? AND product_id = ?').run(cart.id, productId);
  else {
    const product = db.prepare('SELECT inventory FROM products WHERE id = ?').get(productId);
    if (!product || product.inventory < quantity) return res.status(400).json({ message: 'Quantity exceeds stock.' });
    db.prepare('UPDATE cart_items SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE cart_id = ? AND product_id = ?').run(quantity, cart.id, productId);
  }
  res.json(getCart(req.user.id));
});

app.delete('/api/cart/items/:productId', requireAuth, (req, res) => {
  const cart = getOrCreateCart(req.user.id);
  db.prepare('DELETE FROM cart_items WHERE cart_id = ? AND product_id = ?').run(cart.id, Number(req.params.productId));
  res.json(getCart(req.user.id));
});

app.delete('/api/cart', requireAuth, (req, res) => {
  const cart = getOrCreateCart(req.user.id);
  db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(cart.id);
  res.json(getCart(req.user.id));
});

app.post('/api/checkout', requireAuth, (req, res) => {
  const { paymentMethod = 'COD', coupon = null, shippingAddress } = req.body;
  const user = req.user;
  if (!shippingAddress && !user.address) return res.status(400).json({ message: 'Shipping address is required.' });
  const cart = getCart(user.id);
  if (cart.items.length === 0) return res.status(400).json({ message: 'Cart is empty.' });

  try {
    const order = db.transaction(() => {
      for (const item of cart.items) {
        const product = db.prepare('SELECT inventory, name FROM products WHERE id = ?').get(item.product.id);
        if (!product || product.inventory < item.quantity) throw new Error(`${item.product.name} is out of stock.`);
      }
      const couponResult = discountForCoupon(coupon, cart.subtotal);
      const discount = couponResult.discount;
      const shipping = couponResult.freeShipping || cart.subtotal > 150 ? 0 : 12;
      const tax = money((cart.subtotal - discount) * 0.0825);
      const total = money(cart.subtotal - discount + shipping + tax);
      const existingCustomer = db.prepare('SELECT id FROM customers WHERE email = ?').get(user.email);
      const customerId = existingCustomer?.id ?? db.prepare('INSERT INTO customers (name, email, address) VALUES (?, ?, ?)').run(user.name, user.email, shippingAddress || user.address).lastInsertRowid;
      db.prepare('UPDATE customers SET name = ?, address = ? WHERE id = ?').run(user.name, shippingAddress || user.address, customerId);
      const orderNumber = `CH-${Date.now()}-${crypto.randomInt(1000, 9999)}`;
      const orderId = db.prepare(`
        INSERT INTO orders (order_number, user_id, customer_id, customer_name, customer_email, customer_address, payment_method, subtotal, shipping, tax, discount, total, status, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', CURRENT_TIMESTAMP)
      `).run(orderNumber, user.id, customerId, user.name, user.email, shippingAddress || user.address, paymentMethod, cart.subtotal, shipping, tax, discount, total).lastInsertRowid;
      const insertItem = db.prepare('INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (?, ?, ?, ?)');
      const updateInventory = db.prepare('UPDATE products SET inventory = inventory - ? WHERE id = ?');
      cart.items.forEach((item) => {
        insertItem.run(orderId, item.product.id, item.quantity, item.product.price);
        updateInventory.run(item.quantity, item.product.id);
      });
      if (couponResult.coupon) {
        db.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?').run(couponResult.coupon.id);
      }
      db.prepare('DELETE FROM cart_items WHERE cart_id = ?').run(cart.id);
      return orderDetails(orderId);
    })();
    res.status(201).json(order);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

app.post('/api/my/orders/:id/buy-again', requireAuth, (req, res) => {
  const order = orderDetails(Number(req.params.id));
  if (!order || order.user_id !== req.user.id) return res.status(404).json({ message: 'Order not found.' });
  const cart = getOrCreateCart(req.user.id);
  const add = db.prepare(`
    INSERT INTO cart_items (cart_id, product_id, quantity)
    VALUES (?, ?, ?)
    ON CONFLICT(cart_id, product_id) DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = CURRENT_TIMESTAMP
  `);
  order.items.forEach((item) => add.run(cart.id, item.product_id, item.quantity));
  res.json(getCart(req.user.id));
});

app.post('/api/reviews', requireAuth, (req, res) => {
  const { productId, orderId, rating, comment } = req.body;
  const purchased = db.prepare(`
    SELECT order_items.id FROM order_items
    JOIN orders ON orders.id = order_items.order_id
    WHERE orders.user_id = ? AND orders.id = ? AND order_items.product_id = ? AND orders.status != 'Cancelled'
  `).get(req.user.id, Number(orderId), Number(productId));
  if (!purchased) return res.status(403).json({ message: 'You can review only products you purchased.' });
  if (!Number.isInteger(Number(rating)) || Number(rating) < 1 || Number(rating) > 5 || !comment?.trim()) {
    return res.status(400).json({ message: 'Rating and review comment are required.' });
  }
  db.prepare(`
    INSERT INTO reviews (user_id, product_id, order_id, rating, comment)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, product_id, order_id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment, created_at = CURRENT_TIMESTAMP
  `).run(req.user.id, Number(productId), Number(orderId), Number(rating), comment.trim());
  res.status(201).json({ ok: true });
});

app.get('/api/products/:id/reviews', (req, res) => {
  res.json(db.prepare(`
    SELECT reviews.*, users.name
    FROM reviews JOIN users ON users.id = reviews.user_id
    WHERE reviews.product_id = ?
    ORDER BY reviews.created_at DESC
  `).all(Number(req.params.id)));
});

app.get('/api/my/orders', requireAuth, (req, res) => {
  const orders = db.prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json(orders.map((order) => orderDetails(order.id)));
});

app.get('/api/my/orders/:id', requireAuth, (req, res) => {
  const order = orderDetails(Number(req.params.id));
  if (!order || order.user_id !== req.user.id) return res.status(404).json({ message: 'Order not found.' });
  res.json(order);
});

app.patch('/api/my/orders/:id/cancel', requireAuth, (req, res) => {
  const order = orderDetails(Number(req.params.id));
  if (!order || order.user_id !== req.user.id) return res.status(404).json({ message: 'Order not found.' });
  if (!['Pending', 'Processing'].includes(order.status)) return res.status(400).json({ message: 'This order can no longer be cancelled.' });
  db.prepare("UPDATE orders SET status = 'Cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(order.id);
  res.json(orderDetails(order.id));
});

app.get('/api/admin/orders', requireAuth, requireAdmin, (_req, res) => {
  const orders = db.prepare('SELECT id FROM orders ORDER BY created_at DESC').all();
  res.json(orders.map((order) => orderDetails(order.id)));
});

app.patch('/api/admin/orders/:id/status', requireAuth, requireAdmin, (req, res) => {
  const { status } = req.body;
  if (!ORDER_STATUSES.includes(status)) return res.status(400).json({ message: 'Invalid order status.' });
  const order = orderDetails(Number(req.params.id));
  if (!order) return res.status(404).json({ message: 'Order not found.' });
  db.prepare('UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, order.id);
  res.json(orderDetails(order.id));
});

app.get('/api/admin/coupons', requireAuth, requireAdmin, (_req, res) => {
  res.json(db.prepare('SELECT * FROM coupons ORDER BY created_at DESC').all());
});

app.post('/api/admin/coupons', requireAuth, requireAdmin, (req, res) => {
  const { code, type, value, minSubtotal = 0, maxDiscount = null, expiresAt = null, usageLimit = null } = req.body;
  if (!code || !['percent', 'fixed', 'shipping'].includes(type) || !Number.isFinite(Number(value))) {
    return res.status(400).json({ message: 'Valid code, type, and value are required.' });
  }
  const id = db.prepare(`
    INSERT INTO coupons (code, type, value, min_subtotal, max_discount, expires_at, usage_limit, active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run(String(code).trim().toUpperCase(), type, Number(value), Number(minSubtotal), maxDiscount, expiresAt, usageLimit).lastInsertRowid;
  res.status(201).json(db.prepare('SELECT * FROM coupons WHERE id = ?').get(id));
});

app.patch('/api/admin/coupons/:id', requireAuth, requireAdmin, (req, res) => {
  const active = req.body.active ? 1 : 0;
  db.prepare('UPDATE coupons SET active = ? WHERE id = ?').run(active, Number(req.params.id));
  res.json(db.prepare('SELECT * FROM coupons WHERE id = ?').get(Number(req.params.id)));
});

app.get('/api/admin/inventory', requireAuth, requireAdmin, (_req, res) => {
  const lowStock = db.prepare('SELECT * FROM products WHERE inventory <= 15 ORDER BY inventory ASC').all().map(toProduct);
  const fastSelling = db.prepare(`
    SELECT products.*, COALESCE(SUM(order_items.quantity), 0) as sold
    FROM products
    LEFT JOIN order_items ON order_items.product_id = products.id
    GROUP BY products.id
    ORDER BY sold DESC
    LIMIT 8
  `).all().map(toProduct);
  const totals = db.prepare(`
    SELECT COUNT(*) as orders, COALESCE(SUM(total), 0) as revenue
    FROM orders WHERE status != 'Cancelled'
  `).get();
  res.json({ lowStock, fastSelling, totals });
});

// Legacy endpoints kept for existing UI pieces.
app.get('/api/orders', (_req, res) => {
  const orders = db.prepare('SELECT id FROM orders ORDER BY created_at DESC LIMIT 20').all();
  res.json(orders.map((order) => orderDetails(order.id)));
});

app.listen(PORT, () => console.log(`Commerce Hub API listening on http://127.0.0.1:${PORT}`));
