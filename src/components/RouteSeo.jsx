import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import seoPages from "../data/seo-pages.json";

const SITE_URL = "https://connect767.com";
const SOCIAL_IMAGE = `${SITE_URL}/connect767-favicon.png`;
const DEFAULT_META = seoPages["/"];
const PRIMARY_NAVIGATION = [
  ["Directory", "/listings"],
  ["Shop", "/shop"],
  ["Community Feed", "/community"],
  ["Custom Uniform Studio", "/uniforms"],
  ["Blog", "/blog"],
];
const PRIVATE_ROUTE_META = {
  "/auth/login": {
    title: "Sign In | Connect767",
    description: "Sign in to manage your Connect767 account, listings, bookings, products and messages.",
    label: "Sign In",
  },
  "/auth/register": {
    title: "Create Your Account & Listing | Connect767",
    description: "Create your Connect767 account, choose a listing plan and add your business or professional profile.",
    label: "Create Account & Listing",
  },
  "/auth/register/buyer": {
    title: "Create a Buyer Account | Connect767",
    description: "Create a Connect767 buyer account to save your team roster and continue checkout.",
    label: "Create Buyer Account",
  },
  "/auth/register/member": {
    title: "Create a Member Account | Connect767",
    description: "Create a private Connect767 account to follow directory profiles.",
    label: "Create Member Account",
  },
  "/auth/forgot-password": {
    title: "Reset Your Password | Connect767",
    description: "Request a secure password reset for your Connect767 account.",
    label: "Reset Password",
  },
  "/auth/reset-password": {
    title: "Choose a New Password | Connect767",
    description: "Choose a new password for your Connect767 account.",
    label: "New Password",
  },
  "/checkout": {
    title: "Secure Checkout | Connect767",
    description: "Review your Connect767 order and complete checkout securely.",
    label: "Checkout",
  },
  "/checkout/thank-you": {
    title: "Order Confirmation | Connect767",
    description: "Review the confirmation details for your Connect767 order.",
    label: "Order Confirmation",
  },
  "/dashboard": {
    title: "Account Dashboard | Connect767",
    description: "Manage your Connect767 listings, bookings, products and account details.",
    label: "Dashboard",
  },
  "/dashboard/network": {
    title: "My Network | Connect767",
    description: "Manage follows, professional connections, requests and privacy settings.",
    label: "My Network",
  },
  "/my-bookings": {
    title: "My Bookings | Connect767",
    description: "Review your bookings, notification preferences and scheduled reminders.",
    label: "My Bookings",
  },
  "/messages": {
    title: "Messages | Connect767",
    description: "Read and manage messages connected to your Connect767 listings.",
    label: "Messages",
  },
  "/saved": {
    title: "Saved Listings | Connect767",
    description: "Review the Connect767 directory listings you have saved.",
    label: "Saved Listings",
  },
  "/shop/customize": {
    title: "Customize Your Product | Connect767",
    description: "Customize your selected Connect767 product before ordering.",
    label: "Product Customizer",
  },
  "/design-studio": {
    title: "AI Clothing Design Studio | Connect767",
    description: "Create apparel concepts and transparent uniform artwork with the Connect767 AI Clothing Design Studio.",
    label: "AI Clothing Design Studio",
  },
};
const NOINDEX_PREFIXES = [
  "/auth",
  "/checkout",
  "/dashboard",
  "/my-bookings",
  "/messages",
  "/saved",
  "/shop/customize",
  "/design-studio",
];

function pageMeta(pathname) {
  if (seoPages[pathname]) return seoPages[pathname];
  if (PRIVATE_ROUTE_META[pathname]) return PRIVATE_ROUTE_META[pathname];
  if (/^\/listings\/[^/]+\/edit$/.test(pathname)) {
    return {
      title: "Edit Your Listing | Connect767",
      description: "Update your Connect767 directory listing information, media, bookings, products and payment settings.",
      label: "Edit Listing",
    };
  }
  if (/^\/listings\/[^/]+$/.test(pathname)) {
    return {
      title: "Directory Profile | Connect767",
      description: "View this business or professional profile in Connect767’s Dominican online directory.",
      label: "Directory Profile",
    };
  }
  if (/^\/shop\/[^/]+$/.test(pathname)) {
    return {
      title: "Shop Product | Connect767",
      description: "View product details, available options and secure checkout information in the Connect767 Shop.",
      label: "Shop Product",
    };
  }
  if (/^\/blog\/[^/]+$/.test(pathname)) {
    return {
      title: "Connect767 Business Story",
      description: "Read stories and practical guidance from the Connect767 community.",
      label: "Article",
    };
  }
  if (/^\/listings\/[^/]+\/shop$/.test(pathname)) {
    return {
      title: "Listing Storefront | Connect767",
      description: "Shop products from this Connect767 directory listing.",
      label: "Listing Storefront",
    };
  }
  return null;
}

function generatedRouteMeta(canonical) {
  const script = document.head.querySelector("#connect767-route-schema");
  if (!script?.textContent) return null;

  try {
    const data = JSON.parse(script.textContent);
    const graph = Array.isArray(data?.["@graph"]) ? data["@graph"] : [];
    const page = graph.find((entry) => entry?.url === canonical && entry?.name && entry?.description);
    if (!page) return null;
    const breadcrumb = graph.find((entry) => entry?.["@type"] === "BreadcrumbList");
    const label = breadcrumb?.itemListElement?.at(-1)?.name || page.name;
    return {
      title: page["@type"] === "Product" ? document.title : page.name,
      description: page.description,
      label,
    };
  } catch {
    return null;
  }
}

function setMeta(selector, attributes) {
  let element = document.head.querySelector(selector);
  if (!element) {
    element = document.createElement("meta");
    document.head.appendChild(element);
  }
  Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
}

function setCanonical(href) {
  let link = document.head.querySelector('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "canonical";
    document.head.appendChild(link);
  }
  link.href = href;
}

function setStructuredData(pathname, meta, canonical) {
  let script = document.head.querySelector("#connect767-route-schema");
  if (!script) {
    script = document.createElement("script");
    script.id = "connect767-route-schema";
    script.type = "application/ld+json";
    document.head.appendChild(script);
  }

  const graph = [
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: "Connect767",
      description: DEFAULT_META.description,
    },
  ];

  if (pathname === "/") {
    graph.push({
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: "Connect767",
      url: `${SITE_URL}/`,
      logo: SOCIAL_IMAGE,
      description: DEFAULT_META.description,
      email: "info@connect767.com",
      telephone: "+1-862-253-2076",
    });
    graph.push(...PRIMARY_NAVIGATION.map(([name, path]) => ({
      "@type": "SiteNavigationElement",
      name,
      url: `${SITE_URL}${path}`,
    })));
  } else {
    graph.push({
      "@type": "WebPage",
      "@id": `${canonical}#webpage`,
      url: canonical,
      name: meta.title,
      description: meta.description,
      isPartOf: { "@id": `${SITE_URL}/#website` },
    });
    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Connect767", item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: meta.label?.trim() || meta.title, item: canonical },
      ],
    });
  }

  script.textContent = JSON.stringify({ "@context": "https://schema.org", "@graph": graph });
}

export default function RouteSeo() {
  const { pathname, search } = useLocation();

  useEffect(() => {
    const normalizedPath = pathname !== "/" ? pathname.replace(/\/$/, "") : "/";
    const canonical = `${SITE_URL}${normalizedPath === "/" ? "/" : normalizedPath}`;
    // A direct request to a generated dynamic route already contains its
    // CMS-specific title and description. Keep those values during hydration
    // instead of replacing them with generic client-side placeholders.
    const generatedMeta = generatedRouteMeta(canonical);
    const meta = generatedMeta || pageMeta(normalizedPath);
    const privateOrMissing = !meta || NOINDEX_PREFIXES.some(
      (prefix) => normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`),
    ) || /^\/listings\/[^/]+\/edit$/.test(normalizedPath);
    const filteredCollection = Boolean(search)
      && (normalizedPath === "/listings" || normalizedPath === "/shop");
    const resolvedMeta = meta || {
      title: "Page Not Found | Connect767",
      description: "The requested Connect767 page could not be found.",
      label: "Not Found",
    };

    document.title = resolvedMeta.title;
    setMeta('meta[name="description"]', { name: "description", content: resolvedMeta.description });
    setMeta('meta[name="robots"]', {
      name: "robots",
      content: privateOrMissing
        ? "noindex, nofollow"
        : filteredCollection
          ? "noindex, follow"
          : "index, follow, max-image-preview:large",
    });
    setMeta('meta[property="og:title"]', { property: "og:title", content: resolvedMeta.title });
    setMeta('meta[property="og:description"]', {
      property: "og:description",
      content: resolvedMeta.description,
    });
    setMeta('meta[property="og:url"]', { property: "og:url", content: canonical });
    // Generated dynamic pages already contain CMS-specific Product/Article
    // schema and social images. Do not replace that richer data with the
    // generic client-side WebPage metadata during hydration.
    if (!generatedMeta) {
      setMeta('meta[property="og:type"]', { property: "og:type", content: "website" });
      setMeta('meta[property="og:site_name"]', { property: "og:site_name", content: "Connect767" });
      setMeta('meta[property="og:image"]', { property: "og:image", content: SOCIAL_IMAGE });
      setMeta('meta[property="og:image:width"]', { property: "og:image:width", content: "512" });
      setMeta('meta[property="og:image:height"]', { property: "og:image:height", content: "512" });
      setMeta('meta[property="og:image:alt"]', {
        property: "og:image:alt",
        content: "Connect767 C logo",
      });
      setMeta('meta[name="twitter:card"]', { name: "twitter:card", content: "summary" });
    }
    setMeta('meta[name="twitter:title"]', { name: "twitter:title", content: resolvedMeta.title });
    setMeta('meta[name="twitter:description"]', {
      name: "twitter:description",
      content: resolvedMeta.description,
    });
    setCanonical(canonical);
    if (!generatedMeta) setStructuredData(normalizedPath, resolvedMeta, canonical);
  }, [pathname, search]);

  return null;
}
