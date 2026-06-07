import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  BadgeCheck,
  Bell,
  CircleDollarSign,
  CreditCard,
  Heart,
  Minus,
  PackageCheck,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Star,
  Truck,
  User
} from 'lucide-react';
import './styles.css';

const API = 'http://127.0.0.1:4000/api';
const STATUSES = ['Pending', 'Processing', 'Packed', 'Shipped', 'Out for Delivery', 'Delivered', 'Cancelled'];

function currency(value) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value || 0);
}

async function request(path, options = {}, token = '') {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Something went wrong.');
  return data;
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem('commerce-token') || '');
  const [user, setUser] = useState(() => JSON.parse(localStorage.getItem('commerce-user') || 'null'));
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState(['All']);
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('Featured');
  const [cart, setCart] = useState({ items: [], subtotal: 0, shipping: 0, tax: 0, total: 0 });
  const [orders, setOrders] = useState([]);
  const [adminOrders, setAdminOrders] = useState([]);
  const [recommendations, setRecommendations] = useState([]);
  const [wishlist, setWishlist] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [compare, setCompare] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [inventory, setInventory] = useState({ lowStock: [], fastSelling: [], totals: { orders: 0, revenue: 0 } });
  const [couponForm, setCouponForm] = useState({ code: '', type: 'percent', value: 10, minSubtotal: 0, maxDiscount: '', expiresAt: '', usageLimit: '' });
  const [reviewForm, setReviewForm] = useState({ productId: '', orderId: '', rating: 5, comment: '' });
  const [view, setView] = useState('shop');
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '', phone: '', address: '' });
  const [checkout, setCheckout] = useState({ address: '', paymentMethod: 'COD', coupon: '' });
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  const authed = Boolean(token && user);
  const cartCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);

  const visibleProducts = useMemo(() => {
    const filtered = products
      .filter((product) => category === 'All' || product.category === category)
      .filter((product) => !search || `${product.name} ${product.description}`.toLowerCase().includes(search.toLowerCase()));
    if (sort === 'Price low') return [...filtered].sort((a, b) => a.price - b.price);
    if (sort === 'Price high') return [...filtered].sort((a, b) => b.price - a.price);
    if (sort === 'Rating') return [...filtered].sort((a, b) => b.rating - a.rating);
    return [...filtered].sort((a, b) => Number(b.featured) - Number(a.featured) || b.rating - a.rating);
  }, [products, category, search, sort]);

  const featured = products.filter((product) => product.featured).slice(0, 3);

  useEffect(() => {
    request('/products').then(setProducts).catch((error) => setMessage(error.message));
    request('/categories').then(setCategories).catch(() => {});
  }, []);

  useEffect(() => {
    if (!token || !user) return;
    localStorage.setItem('commerce-token', token);
    localStorage.setItem('commerce-user', JSON.stringify(user));
    setCheckout((current) => ({ ...current, address: current.address || user.address || '' }));
    refreshCart();
    refreshOrders();
    refreshPersonalization();
    if (user.role === 'admin') refreshAdmin();
  }, [token, user?.id]);

  async function refreshCart() {
    if (token) setCart(await request('/cart', {}, token));
  }

  async function refreshOrders() {
    if (token) setOrders(await request('/my/orders', {}, token));
  }

  async function refreshAdminOrders() {
    if (token && user?.role === 'admin') setAdminOrders(await request('/admin/orders', {}, token));
  }

  async function refreshPersonalization() {
    if (!token) return;
    const [recData, wishData, notificationData] = await Promise.all([
      request('/recommendations', {}, token),
      request('/wishlist', {}, token),
      request('/notifications', {}, token)
    ]);
    setRecommendations(recData);
    setWishlist(wishData);
    setNotifications(notificationData);
  }

  async function refreshAdmin() {
    await refreshAdminOrders();
    const [couponData, inventoryData] = await Promise.all([
      request('/admin/coupons', {}, token),
      request('/admin/inventory', {}, token)
    ]);
    setCoupons(couponData);
    setInventory(inventoryData);
  }

  async function submitAuth(event) {
    event.preventDefault();
    setLoading(true);
    setMessage('');
    try {
      const path = authMode === 'login' ? '/auth/login' : '/auth/register';
      const result = await request(path, { method: 'POST', body: JSON.stringify(authForm) });
      setToken(result.token);
      setUser(result.user);
      setAuthOpen(false);
      setMessage(authMode === 'login' ? 'Signed in successfully.' : 'Account created successfully.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  }

  function signOut() {
    localStorage.removeItem('commerce-token');
    localStorage.removeItem('commerce-user');
    setToken('');
    setUser(null);
    setCart({ items: [], subtotal: 0, shipping: 0, tax: 0, total: 0 });
    setOrders([]);
    setAdminOrders([]);
    setView('shop');
  }

  async function addToCart(productId) {
    if (!authed) {
      setAuthOpen(true);
      setMessage('Please sign in to add items to your cart.');
      return;
    }
    try {
      setCart(await request('/cart/items', { method: 'POST', body: JSON.stringify({ productId, quantity: 1 }) }, token));
      refreshPersonalization();
      setMessage('Item added to cart.');
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function updateQuantity(productId, quantity) {
    try {
      setCart(await request(`/cart/items/${productId}`, { method: 'PATCH', body: JSON.stringify({ quantity }) }, token));
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function removeItem(productId) {
    setCart(await request(`/cart/items/${productId}`, { method: 'DELETE' }, token));
  }

  async function placeOrder(event) {
    event.preventDefault();
    if (!checkout.address.trim()) {
      setMessage('Shipping address is required.');
      return;
    }
    try {
      const order = await request('/checkout', {
        method: 'POST',
        body: JSON.stringify({
          shippingAddress: checkout.address,
          paymentMethod: checkout.paymentMethod,
          coupon: checkout.coupon.trim().toUpperCase() || null
        })
      }, token);
      setSelectedOrder(order);
      await refreshCart();
      await refreshOrders();
      if (user?.role === 'admin') await refreshAdminOrders();
      setView('orders');
      setMessage(`Order ${order.order_number} placed successfully.`);
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function cancelOrder(orderId) {
    try {
      const order = await request(`/my/orders/${orderId}/cancel`, { method: 'PATCH' }, token);
      setSelectedOrder(order);
      await refreshOrders();
      setMessage('Order cancelled.');
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function updateOrderStatus(orderId, status) {
    try {
      await request(`/admin/orders/${orderId}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }, token);
      await refreshAdmin();
      await refreshOrders();
      setMessage('Order status updated.');
    } catch (error) {
      setMessage(error.message);
    }
  }

  async function toggleWishlist(productId) {
    if (!authed) {
      setAuthOpen(true);
      return;
    }
    const exists = wishlist.some((item) => item.id === productId);
    await request(`/wishlist/${productId}`, { method: exists ? 'DELETE' : 'POST' }, token);
    await refreshPersonalization();
    setMessage(exists ? 'Removed from wishlist.' : 'Added to wishlist with price and stock alerts.');
  }

  function toggleCompare(product) {
    setCompare((current) => {
      if (current.some((item) => item.id === product.id)) return current.filter((item) => item.id !== product.id);
      return [...current.slice(-3), product];
    });
  }

  async function markNotificationsRead() {
    await request('/notifications/read', { method: 'PATCH' }, token);
    await refreshPersonalization();
  }

  async function buyAgain(orderId) {
    setCart(await request(`/my/orders/${orderId}/buy-again`, { method: 'POST' }, token));
    setView('cart');
    setMessage('Order items added back to cart.');
  }

  async function submitReview(event) {
    event.preventDefault();
    await request('/reviews', { method: 'POST', body: JSON.stringify(reviewForm) }, token);
    setReviewForm({ productId: '', orderId: '', rating: 5, comment: '' });
    setMessage('Review submitted.');
  }

  async function createCoupon(event) {
    event.preventDefault();
    await request('/admin/coupons', {
      method: 'POST',
      body: JSON.stringify({
        code: couponForm.code,
        type: couponForm.type,
        value: Number(couponForm.value),
        minSubtotal: Number(couponForm.minSubtotal || 0),
        maxDiscount: couponForm.maxDiscount ? Number(couponForm.maxDiscount) : null,
        expiresAt: couponForm.expiresAt || null,
        usageLimit: couponForm.usageLimit ? Number(couponForm.usageLimit) : null
      })
    }, token);
    setCouponForm({ code: '', type: 'percent', value: 10, minSubtotal: 0, maxDiscount: '', expiresAt: '', usageLimit: '' });
    await refreshAdmin();
    setMessage('Coupon created.');
  }

  async function toggleCouponActive(coupon) {
    await request(`/admin/coupons/${coupon.id}`, { method: 'PATCH', body: JSON.stringify({ active: !coupon.active }) }, token);
    await refreshAdmin();
  }

  return (
    <main className="app-shell">
      <nav className="topbar">
        <button className="brand" onClick={() => setView('shop')}>
          <span className="brand-mark"><ShoppingBag size={20} /></span>
          <span>Commerce Hub</span>
        </button>
        <div className="nav-stats">
          <button onClick={() => setView('shop')} className={view === 'shop' ? 'nav-active' : ''}>Shop</button>
          <button onClick={() => setView('cart')} className={view === 'cart' ? 'nav-active' : ''}><ShoppingBag size={16} /> Cart {cartCount}</button>
          <button onClick={() => setView('orders')} className={view === 'orders' ? 'nav-active' : ''}><PackageCheck size={16} /> My Orders</button>
          {user?.role === 'admin' && <button onClick={() => setView('admin')} className={view === 'admin' ? 'nav-active' : ''}><ShieldCheck size={16} /> Admin</button>}
          {authed ? <button onClick={signOut}><User size={16} /> {user.name}</button> : <button onClick={() => setAuthOpen(true)}><User size={16} /> Sign in</button>}
        </div>
      </nav>

      {message && <div className="status-banner">{message}<button onClick={() => setMessage('')}>x</button></div>}

      {view === 'shop' && (
        <>
          <section className="hero">
            <div className="hero-copy">
              <span className="eyebrow"><Sparkles size={16} /> Curated marketplace</span>
              <h1>Commerce Hub</h1>
              <p>Shop fast-moving essentials with real accounts, database cart, secure checkout, order tracking, and admin order management.</p>
              <button className="primary-link" onClick={() => document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' })}>Browse catalog</button>
            </div>
            <div className="deal-panel">
              <span><BadgeCheck size={17} /> Secure flow</span>
              <h2>Cart and orders are stored in SQLite</h2>
              <p>Every checkout creates a unique order ID and order status timeline.</p>
            </div>
          </section>

          <section className="metrics">
            <div><strong>{products.length}</strong><span>Products stocked</span></div>
            <div><strong>{cartCount}</strong><span>Items in cart</span></div>
            <div><strong>{orders.length}</strong><span>Your orders</span></div>
          </section>

          <section className="feature-strip">
            {featured.map((product) => (
              <button key={product.id} onClick={() => addToCart(product.id)}>
                <img src={product.image} alt="" />
                <span><small>Featured</small><strong>{product.name}</strong></span>
              </button>
            ))}
          </section>

          {authed && (
            <section className="smart-section">
              <div className="section-head">
                <div>
                  <span className="eyebrow"><Sparkles size={16} /> Smart recommendations</span>
                  <h2>Picked from your cart, wishlist, orders, and views</h2>
                </div>
              </div>
              <div className="mini-grid">
                {recommendations.map((product) => <ProductMini key={product.id} product={product} addToCart={addToCart} />)}
              </div>
            </section>
          )}

          <section className="commerce-grid" id="catalog">
            <div className="catalog">
              <div className="section-head">
                <div>
                  <span className="eyebrow"><SlidersHorizontal size={16} /> Live catalog</span>
                  <h2>Products</h2>
                </div>
                <label className="search-field">
                  <Search size={18} />
                  <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search products" />
                </label>
                <select value={sort} onChange={(event) => setSort(event.target.value)} className="sort-select" aria-label="Sort products">
                  <option>Featured</option>
                  <option>Rating</option>
                  <option>Price low</option>
                  <option>Price high</option>
                </select>
              </div>
              <div className="tabs">
                {categories.map((item) => <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>{item}</button>)}
              </div>
              <div className="product-grid">
                {visibleProducts.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    addToCart={addToCart}
                    onWishlist={toggleWishlist}
                    onCompare={toggleCompare}
                    wished={wishlist.some((item) => item.id === product.id)}
                    compared={compare.some((item) => item.id === product.id)}
                  />
                ))}
              </div>
            </div>
            <aside className="side-stack">
              <CartPanel cart={cart} checkout={checkout} setCheckout={setCheckout} updateQuantity={updateQuantity} removeItem={removeItem} placeOrder={placeOrder} />
              {authed && <WishlistPanel user={user} wishlist={wishlist} notifications={notifications} markRead={markNotificationsRead} addToCart={addToCart} />}
            </aside>
          </section>
          {compare.length > 0 && <ComparePanel items={compare} onClose={(id) => setCompare((items) => items.filter((item) => item.id !== id))} />}
        </>
      )}

      {view === 'cart' && <section className="standalone-view"><CartPanel full cart={cart} checkout={checkout} setCheckout={setCheckout} updateQuantity={updateQuantity} removeItem={removeItem} placeOrder={placeOrder} /></section>}
      {view === 'orders' && <OrdersView orders={orders} selectedOrder={selectedOrder} setSelectedOrder={setSelectedOrder} cancelOrder={cancelOrder} buyAgain={buyAgain} reviewForm={reviewForm} setReviewForm={setReviewForm} submitReview={submitReview} />}
      {view === 'admin' && user?.role === 'admin' && <AdminView orders={adminOrders} updateOrderStatus={updateOrderStatus} coupons={coupons} couponForm={couponForm} setCouponForm={setCouponForm} createCoupon={createCoupon} toggleCouponActive={toggleCouponActive} inventory={inventory} />}
      {authOpen && <AuthModal authMode={authMode} setAuthMode={setAuthMode} authForm={authForm} setAuthForm={setAuthForm} submitAuth={submitAuth} loading={loading} onClose={() => setAuthOpen(false)} />}
    </main>
  );
}

function ProductCard({ product, addToCart, onWishlist, onCompare, wished, compared }) {
  return (
    <article className="product-card">
      <div className="image-wrap">
        <img src={product.image} alt={product.name} />
        {product.featured && <span className="stock-badge">Featured</span>}
        <div className="card-actions">
          <button className={wished ? 'active' : ''} onClick={() => onWishlist(product.id)}><Heart size={16} /></button>
          <button className={compared ? 'active' : ''} onClick={() => onCompare(product)}><Star size={16} /></button>
        </div>
      </div>
      <div className="product-body">
        <div className="product-title">
          <h3>{product.name}</h3>
          <strong>{currency(product.price)}</strong>
        </div>
        <p>{product.description}</p>
        <div className="product-meta">
          <span>{product.category}</span>
          <span>{product.rating.toFixed(1)} rating</span>
          <span>{product.inventory} left</span>
        </div>
        <button className="checkout-button" onClick={() => addToCart(product.id)}>Add to cart</button>
      </div>
    </article>
  );
}

function ProductMini({ product, addToCart }) {
  return (
    <button className="mini-product" onClick={() => addToCart(product.id)}>
      <img src={product.image} alt="" />
      <span><strong>{product.name}</strong><small>{product.category} · {currency(product.price)}</small></span>
    </button>
  );
}

function WishlistPanel({ user, wishlist, notifications, markRead, addToCart }) {
  const unread = notifications.filter((item) => !item.read);
  return (
    <section className="info-panel">
      <span className="eyebrow"><Bell size={16} /> Wishlist alerts</span>
      <p className="muted">Share link: /api/wishlist/share/{user.id}</p>
      {wishlist.slice(0, 4).map((product) => (
        <button key={product.id} onClick={() => addToCart(product.id)}>{product.name}<strong>{currency(product.price)}</strong></button>
      ))}
      {notifications.slice(0, 4).map((item) => (
        <div className={`notice ${item.read ? '' : 'unread'}`} key={item.id}>
          <strong>{item.title}</strong>
          <span>{item.body}</span>
        </div>
      ))}
      {unread.length > 0 && <button className="secondary-button" onClick={markRead}>Mark alerts read</button>}
    </section>
  );
}

function ComparePanel({ items, onClose }) {
  return (
    <section className="compare-panel">
      <div className="section-head">
        <div><span className="eyebrow"><Star size={16} /> Product comparison</span><h2>Compare products</h2></div>
      </div>
      <div className="compare-grid">
        {items.map((item) => (
          <article key={item.id}>
            <button onClick={() => onClose(item.id)}>x</button>
            <img src={item.image} alt="" />
            <h3>{item.name}</h3>
            <p>{currency(item.price)}</p>
            <span>{item.rating.toFixed(1)} rating</span>
            <span>{item.inventory} in stock</span>
            <span>{item.category}</span>
            <span>{item.inventory > 20 ? 'Fast delivery' : 'Standard delivery'}</span>
          </article>
        ))}
      </div>
    </section>
  );
}

function CartPanel({ cart, checkout, setCheckout, updateQuantity, removeItem, placeOrder, full = false }) {
  return (
    <aside className={`checkout-panel ${full ? 'full-cart' : ''}`}>
      <div className="section-head compact">
        <div>
          <span className="eyebrow"><CircleDollarSign size={16} /> Checkout</span>
          <h2>Your cart</h2>
        </div>
      </div>
      <div className="cart-list">
        {cart.items.length === 0 ? <p className="muted">Your cart is empty.</p> : cart.items.map(({ product, quantity }) => (
          <div className="cart-line cart-edit" key={product.id}>
            <span>{product.name}</span>
            <strong>{quantity} x {currency(product.price)}</strong>
            <div>
              <button onClick={() => updateQuantity(product.id, quantity - 1)}><Minus size={14} /></button>
              <button onClick={() => updateQuantity(product.id, quantity + 1)}><Plus size={14} /></button>
              <button onClick={() => removeItem(product.id)}>Remove</button>
            </div>
          </div>
        ))}
      </div>
      <div className="totals">
        <span>Subtotal <strong>{currency(cart.subtotal)}</strong></span>
        <span>Shipping <strong>{cart.shipping === 0 ? 'Free' : currency(cart.shipping)}</strong></span>
        <span>Tax <strong>{currency(cart.tax)}</strong></span>
        <span className="grand-total">Total <strong>{currency(cart.total)}</strong></span>
      </div>
      <form onSubmit={placeOrder}>
        <textarea value={checkout.address} onChange={(event) => setCheckout({ ...checkout, address: event.target.value })} placeholder="Shipping address" />
        <select value={checkout.paymentMethod} onChange={(event) => setCheckout({ ...checkout, paymentMethod: event.target.value })}>
          <option>COD</option><option>UPI</option><option>Card</option><option>Net Banking</option>
        </select>
        <input value={checkout.coupon} onChange={(event) => setCheckout({ ...checkout, coupon: event.target.value })} placeholder="Coupon code" />
        <button className="checkout-button" type="submit" disabled={cart.items.length === 0}>Place secure order</button>
      </form>
    </aside>
  );
}

function OrdersView({ orders, selectedOrder, setSelectedOrder, cancelOrder, buyAgain, reviewForm, setReviewForm, submitReview }) {
  const order = selectedOrder || orders[0];
  return (
    <section className="orders-layout">
      <aside className="orders-list">
        <span className="eyebrow"><PackageCheck size={16} /> My Orders</span>
        {orders.length === 0 ? <p className="muted">No orders yet.</p> : orders.map((item) => (
          <button key={item.id} onClick={() => setSelectedOrder(item)}>
            <strong>{item.order_number}</strong>
            <span>{item.status} · {currency(item.total)}</span>
          </button>
        ))}
      </aside>
      <OrderDetails order={order} cancelOrder={cancelOrder} buyAgain={buyAgain} reviewForm={reviewForm} setReviewForm={setReviewForm} submitReview={submitReview} />
    </section>
  );
}

function OrderDetails({ order, cancelOrder, buyAgain, reviewForm, setReviewForm, submitReview }) {
  if (!order) return <section className="order-detail"><p className="muted">Select an order to view details.</p></section>;
  const index = STATUSES.indexOf(order.status);
  return (
    <section className="order-detail">
      <div className="section-head">
        <div>
          <span className="eyebrow"><Truck size={16} /> Order tracking</span>
          <h2>{order.order_number}</h2>
        </div>
        <strong className="status-pill">{order.status}</strong>
      </div>
      <div className="status-track">
        {['Pending', 'Processing', 'Packed', 'Shipped', 'Out for Delivery', 'Delivered'].map((status, statusIndex) => <span key={status} className={statusIndex <= index && order.status !== 'Cancelled' ? 'done' : ''}>{status}</span>)}
      </div>
      <div className="order-items">
        {order.items.map((item) => <div key={item.id}><span>{item.quantity} x {item.name}</span><strong>{currency(item.quantity * item.unit_price)}</strong></div>)}
      </div>
      <p><strong>Ship to:</strong> {order.customer_address}</p>
      <p><strong>Payment:</strong> {order.payment_method}</p>
      <p><strong>Total:</strong> {currency(order.total)}</p>
      <button className="secondary-button" onClick={() => buyAgain(order.id)}>Buy again</button>
      {['Pending', 'Processing'].includes(order.status) && <button className="secondary-danger" onClick={() => cancelOrder(order.id)}>Cancel order</button>}
      {order.items.length > 0 && (
        <form className="review-form" onSubmit={submitReview}>
          <span className="eyebrow">Purchased product review</span>
          <select value={reviewForm.productId} onChange={(event) => setReviewForm({ ...reviewForm, productId: event.target.value, orderId: order.id })}>
            <option value="">Choose product</option>
            {order.items.map((item) => <option key={item.product_id} value={item.product_id}>{item.name}</option>)}
          </select>
          <select value={reviewForm.rating} onChange={(event) => setReviewForm({ ...reviewForm, rating: Number(event.target.value), orderId: order.id })}>
            {[5, 4, 3, 2, 1].map((rating) => <option key={rating} value={rating}>{rating} stars</option>)}
          </select>
          <textarea value={reviewForm.comment} onChange={(event) => setReviewForm({ ...reviewForm, comment: event.target.value, orderId: order.id })} placeholder="Write your review" />
          <button className="checkout-button">Submit review</button>
        </form>
      )}
    </section>
  );
}

function AdminView({ orders, updateOrderStatus, coupons, couponForm, setCouponForm, createCoupon, toggleCouponActive, inventory }) {
  return (
    <section className="admin-view">
      <div className="section-head">
        <div>
          <span className="eyebrow"><ShieldCheck size={16} /> Admin panel</span>
          <h2>Order Management</h2>
        </div>
      </div>
      <div className="admin-table">
        {orders.map((order) => (
          <article key={order.id}>
            <div><strong>{order.order_number}</strong><span>{order.customer_name} · {order.customer_email}</span></div>
            <div><span>{order.items.length} items</span><strong>{currency(order.total)}</strong></div>
            <select value={order.status} onChange={(event) => updateOrderStatus(order.id, event.target.value)}>
              {STATUSES.map((status) => <option key={status}>{status}</option>)}
            </select>
          </article>
        ))}
      </div>
      <div className="admin-dashboard">
        <section>
          <span className="eyebrow">Inventory dashboard</span>
          <h3>{inventory.totals.orders} orders · {currency(inventory.totals.revenue)} revenue</h3>
          <div className="mini-list">
            <strong>Low stock</strong>
            {inventory.lowStock.slice(0, 5).map((item) => <span key={item.id}>{item.name} · {item.inventory} left</span>)}
          </div>
          <div className="mini-list">
            <strong>Fast selling</strong>
            {inventory.fastSelling.slice(0, 5).map((item) => <span key={item.id}>{item.name} · {item.sold || 0} sold</span>)}
          </div>
        </section>
        <section>
          <span className="eyebrow">Coupon engine</span>
          <form className="coupon-admin" onSubmit={createCoupon}>
            <input placeholder="Code" value={couponForm.code} onChange={(event) => setCouponForm({ ...couponForm, code: event.target.value })} />
            <select value={couponForm.type} onChange={(event) => setCouponForm({ ...couponForm, type: event.target.value })}><option value="percent">Percent</option><option value="fixed">Fixed</option><option value="shipping">Free shipping</option></select>
            <input type="number" placeholder="Value" value={couponForm.value} onChange={(event) => setCouponForm({ ...couponForm, value: event.target.value })} />
            <input type="number" placeholder="Min subtotal" value={couponForm.minSubtotal} onChange={(event) => setCouponForm({ ...couponForm, minSubtotal: event.target.value })} />
            <input type="number" placeholder="Max discount" value={couponForm.maxDiscount} onChange={(event) => setCouponForm({ ...couponForm, maxDiscount: event.target.value })} />
            <input type="date" value={couponForm.expiresAt} onChange={(event) => setCouponForm({ ...couponForm, expiresAt: event.target.value })} />
            <input type="number" placeholder="Usage limit" value={couponForm.usageLimit} onChange={(event) => setCouponForm({ ...couponForm, usageLimit: event.target.value })} />
            <button className="checkout-button">Create coupon</button>
          </form>
          <div className="mini-list">
            {coupons.map((coupon) => <button key={coupon.id} onClick={() => toggleCouponActive(coupon)}>{coupon.code} · {coupon.type} · {coupon.active ? 'Active' : 'Paused'}</button>)}
          </div>
        </section>
      </div>
    </section>
  );
}

function AuthModal({ authMode, setAuthMode, authForm, setAuthForm, submitAuth, loading, onClose }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section className="account-modal" onClick={(event) => event.stopPropagation()}>
        <button className="close-button" onClick={onClose}>x</button>
        <div>
          <span className="eyebrow"><User size={16} /> Customer account</span>
          <h2>{authMode === 'login' ? 'Sign in' : 'Create account'}</h2>
          <form onSubmit={submitAuth} className="account-form">
            {authMode === 'register' && <input value={authForm.name} onChange={(event) => setAuthForm({ ...authForm, name: event.target.value })} placeholder="Full name" />}
            <input type="email" value={authForm.email} onChange={(event) => setAuthForm({ ...authForm, email: event.target.value })} placeholder="Email" />
            <input type="password" value={authForm.password} onChange={(event) => setAuthForm({ ...authForm, password: event.target.value })} placeholder="Password" />
            {authMode === 'register' && <input value={authForm.phone} onChange={(event) => setAuthForm({ ...authForm, phone: event.target.value })} placeholder="Phone" />}
            {authMode === 'register' && <textarea value={authForm.address} onChange={(event) => setAuthForm({ ...authForm, address: event.target.value })} placeholder="Address" />}
            <button className="checkout-button" disabled={loading}>{loading ? 'Please wait...' : authMode === 'login' ? 'Sign in' : 'Create account'}</button>
          </form>
          <button className="secondary-button" onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}>
            {authMode === 'login' ? 'Create a new account' : 'I already have an account'}
          </button>
        </div>
        <div className="account-orders">
          <span className="eyebrow"><CreditCard size={16} /> Admin demo</span>
          <p className="muted">Use admin@commercehub.local with password admin123 to manage order statuses.</p>
          <p className="muted">Customer accounts use hashed passwords and token sessions.</p>
        </div>
      </section>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
