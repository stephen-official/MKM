import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { ChevronDown, LogOut, Menu, X } from "lucide-react";
import logo from "../mkmLogo.png";
import { phoneTabs } from "../features/featureNav.js";
import { KitchenSelector } from "./KitchenSelector.jsx";
import { KitchenRequiredPrompt } from "./KitchenRequiredPrompt.jsx";

/* The shell mirrors the kitchen app (client-web KitchenHeader + KitchenBottomNav): a glass header with the
   brand and Log out. Navigation is the side menu (Anand, 2026-11-14, copied from HungerHunt's layout):
   - laptop: a slim icon rail that widens when the mouse (or keyboard focus) is on it;
   - phone: a Menu button in the header opens it as a drawer, and a floating pill keeps four tabs at the bottom.
   Groups (Master data, Purchasing…) fold open to show their tabs; the Super admin section sits at the end. */

const isInside = (pathname, path) => pathname === path || pathname.startsWith(`${path}/`);

const MenuLink = ({ to, label, icon: Icon, hiddenFromAdmins, child = false }) => (
  <NavLink
    to={to}
    className={({ isActive }) => `side-menu__link${child ? " side-menu__link--child" : ""}${isActive ? " side-menu__link--active" : ""}`}
    title={hiddenFromAdmins ? `${label} (hidden from admins)` : label}
  >
    {Icon && (
      <span className="side-menu__icon" aria-hidden="true">
        <Icon size={20} strokeWidth={1.7} />
        {hiddenFromAdmins && <span className="app-nav__dot" />}
      </span>
    )}
    <span className="side-menu__label">{label}</span>
    {hiddenFromAdmins && <span className="sr-only">Hidden from admins</span>}
  </NavLink>
);

/* One entry with tabs: the title opens the group's first tab, the chevron folds it. The group holding the
   current page starts open; a fold the person made by hand wins over that. */
const MenuGroup = ({ item, pathname, folds, onFold }) => {
  const active = isInside(pathname, item.path);
  const open = folds[item.path] ?? active;
  const Icon = item.icon;
  return (
    <div className={`side-menu__group${open ? " side-menu__group--open" : ""}`}>
      <div className="side-menu__group-head">
        <MenuLink to={item.path} label={item.label} icon={Icon} hiddenFromAdmins={item.hiddenFromAdmins} />
        <button
          type="button"
          className="side-menu__fold"
          aria-expanded={open}
          aria-label={`${open ? "Fold" : "Open"} ${item.label}`}
          onClick={() => onFold(item.path, !open)}
        >
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <div className="side-menu__children">
          {item.tabs.map((tab) => (
            <MenuLink key={tab.slug} to={`${item.path}/${tab.slug}`} label={tab.label} child />
          ))}
        </div>
      )}
    </div>
  );
};

const SideMenu = ({ sections, pathname, open, onClose }) => {
  const [folds, setFolds] = useState({});
  const onFold = (path, value) => setFolds((current) => ({ ...current, [path]: value }));
  // The track: invisible on phones (the drawer works as before); on a laptop, a strip under the header in which the rail
  // sticks 22px from the top, so it rises with the page as the header scrolls away (moved by the browser, no script).
  return (
    <div className="side-menu-track">
      <button type="button" className={`side-menu__backdrop${open ? " side-menu__backdrop--open" : ""}`} aria-label="Close menu" tabIndex={-1} onClick={onClose} />
      <nav className={`side-menu${open ? " side-menu--open" : ""}`} id="side-menu" aria-label="Main navigation" onClick={(event) => { if (event.target.closest("a")) onClose(); }}>
        <div className="side-menu__top">
          <span className="side-menu__heading">Menu</span>
          <button type="button" className="side-menu__close" aria-label="Close menu" onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <KitchenSelector />
        {sections.map((section) => (
          <div className="side-menu__section" key={section.title}>
            <p className="side-menu__title">{section.title}</p>
            {section.items.map((item) => {
              if (!item.tabs) return <MenuLink key={item.path} to={item.path} label={item.label} icon={item.icon} hiddenFromAdmins={item.hiddenFromAdmins} />;
              if (item.flat) return item.tabs.map((tab) => <MenuLink key={tab.slug} to={`${item.path}/${tab.slug}`} label={tab.label} icon={tab.icon || item.icon} />);
              return <MenuGroup key={item.path} item={item} pathname={pathname} folds={folds} onFold={onFold} />;
            })}
          </div>
        ))}
      </nav>
    </div>
  );
};

export const Layout = ({ onLogout, sections, children }) => {
  const location = useLocation();
  const tabs = phoneTabs(sections);
  const activeIndex = tabs.findIndex((item) => isInside(location.pathname, item.path));
  const itemRefs = useRef([]);
  const [bubble, setBubble] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);

  // A route change moves keyboard focus to the newly rendered page.
  useEffect(() => {
    requestAnimationFrame(() => document.querySelector("#admin-main")?.focus());
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (event) => { if (event.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  // The glass bubble under the current bottom tab (phone only).
  useLayoutEffect(() => {
    const measure = () => {
      const el = itemRefs.current[activeIndex];
      if (!el) { setBubble(null); return; }
      setBubble({ width: `${el.offsetWidth}px`, transform: `translateX(${el.offsetLeft}px)` });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [activeIndex, tabs.length]);

  return (
    <div className="layout">
      <a className="skip-link" href="#admin-main">Skip to main content</a>
      <header className="app-header">
        <div className="app-header__lead">
          {sections.length > 0 && (
            <button type="button" className="app-header__action app-header__menu" aria-label="Open menu" aria-expanded={menuOpen} aria-controls="side-menu" onClick={() => setMenuOpen(true)}>
              <Menu size={21} aria-hidden="true" />
            </button>
          )}
          <Link to="/" className="app-header__brand" aria-label="Montessori Kitchen admin console">
            <span className="app-header__mark" aria-hidden="true"><img src={logo} alt="" /></span>
            <span className="app-header__identity">
              <p className="app-header__organization">Montessori Group of Schools</p>
              <h1 className="app-header__title">Admin console</h1>
            </span>
          </Link>
        </div>
        <div className="app-header__actions">
          <button type="button" className="app-header__action" aria-label="Log out" title="Log out" onClick={onLogout}>
            <LogOut size={21} aria-hidden="true" />
          </button>
        </div>
      </header>

      {sections.length > 0 && <SideMenu sections={sections} pathname={location.pathname} open={menuOpen} onClose={() => setMenuOpen(false)} />}

      {tabs.length > 0 && (
        <nav className="app-nav" aria-label="Main tabs">
          <div className="app-nav__items">
            {bubble && <span className="app-nav__bubble" aria-hidden="true" style={bubble} />}
            {tabs.map(({ label, path, icon: Icon }, index) => (
              <NavLink
                key={path}
                to={path}
                ref={(el) => { itemRefs.current[index] = el; }}
                className={({ isActive }) => `app-nav__item${isActive ? " app-nav__item--active" : ""}`}
              >
                <span className="app-nav__icon-wrap" aria-hidden="true">
                  <Icon size={20} strokeWidth={index === activeIndex ? 1.8 : 1.6} />
                </span>
                <span className="app-nav__label">{label}</span>
              </NavLink>
            ))}
          </div>
        </nav>
      )}

      <main id="admin-main" className="layout-main" tabIndex="-1">
        {children}
      </main>
      <KitchenRequiredPrompt />
    </div>
  );
};
