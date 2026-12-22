<?php
/**
 * Custom Post Types and taxonomies: `listing` (the directory) and
 * `uniform_template` (the Uniform Studio's template gallery), plus the
 * `listing_category` taxonomy. Field names throughout this plugin are
 * chosen to match src/lib/mappers.js in the React app exactly — see
 * WORDPRESS.md in the frontend repo for the full field-by-field spec this
 * was built against.
 */

if (!defined('ABSPATH')) {
    exit;
}

class C767_Post_Types
{
    // WordPress post_type is limited to 20 characters.
    public const PRODUCT_REVIEW = 'c767_product_review';
    private const LISTING_INDUSTRY_EXPANSION_OPTION = 'c767_listing_industry_expansion_1';
    private const NEW_LISTING_INDUSTRIES = [
        'music-artiste', 'dj-services', 'live-bands-and-musicians', 'mcs-and-event-hosts',
        'event-photography-and-videography', 'sound-and-lighting-services',
        'tour-guides-and-excursions', 'home-and-commercial-cleaning', 'ac-and-refrigeration-repair', 'mechanic',
        'event-venues', 'tents-tables-and-chairs', 'live-music-and-concerts',
    ];

    public static function init()
    {
        add_action('init', [__CLASS__, 'register_post_types']);
        add_action('init', [__CLASS__, 'register_taxonomies']);
        // Runs after the taxonomy is registered on the same 'init' hook
        // (default priority registers at 10, this at 20).
        add_action('init', [__CLASS__, 'cleanup_stray_industry_terms'], 20);
        add_action('init', [__CLASS__, 'repair_listing_category_assignments'], 21);
        add_action('init', [__CLASS__, 'add_listing_industry_terms'], 22);
        add_action('rest_api_init', [__CLASS__, 'register_query_vars']);
        add_action('rest_api_init', [__CLASS__, 'register_listing_category_hierarchy_field']);
        add_filter('posts_search', [__CLASS__, 'expand_listing_search'], 10, 2);
    }

    /**
     * Preserve the listing-category hierarchy in public listing responses.
     *
     * WordPress' `_embed` response includes the assigned terms, but omits
     * each term's `parent` property. The headless frontend therefore cannot
     * reliably distinguish a top-level category (Services) from its industry
     * (General Contractor), especially when the child term is returned first.
     */
    public static function register_listing_category_hierarchy_field()
    {
        register_rest_field('listing', 'listing_category_hierarchy', [
            'get_callback' => [__CLASS__, 'get_listing_category_hierarchy'],
            'schema' => [
                'description' => 'Assigned listing categories with their parent term IDs.',
                'type' => 'array',
                'context' => ['view', 'edit'],
                'items' => [
                    'type' => 'object',
                    'properties' => [
                        'id' => ['type' => 'integer'],
                        'name' => ['type' => 'string'],
                        'slug' => ['type' => 'string'],
                        'parent' => ['type' => 'integer'],
                        'taxonomy' => ['type' => 'string'],
                    ],
                ],
            ],
        ]);

        register_rest_field('listing', 'featured_image', [
            'get_callback' => [__CLASS__, 'get_listing_featured_image'],
            'schema' => [
                'description' => 'Responsive listing cover image data for directory cards.',
                'type' => ['object', 'null'],
                'context' => ['view', 'edit'],
            ],
        ]);

        register_rest_field('listing', 'booking_timezone', [
            'get_callback' => [__CLASS__, 'get_listing_booking_timezone'],
            'schema' => [
                'description' => 'Effective time zone used to validate and confirm bookings for this listing.',
                'type' => 'string',
                'context' => ['view', 'edit'],
            ],
        ]);
    }

    public static function get_listing_booking_timezone($object)
    {
        $post_id = isset($object['id']) ? (int) $object['id'] : 0;
        $timezone = $post_id ? (string) get_post_meta($post_id, '_c767_booking_timezone', true) : '';
        if ($timezone !== '' && in_array($timezone, timezone_identifiers_list(DateTimeZone::ALL_WITH_BC), true)) {
            return $timezone;
        }
        return wp_timezone()->getName();
    }

    public static function get_listing_featured_image($object)
    {
        $post_id = isset($object['id']) ? (int) $object['id'] : 0;
        $attachment_id = $post_id ? (int) get_post_thumbnail_id($post_id) : 0;
        if (!$attachment_id) return null;

        $url = wp_get_attachment_image_url($attachment_id, 'full');
        if (!$url) return null;
        $metadata = wp_get_attachment_metadata($attachment_id);

        return [
            'url' => $url,
            'srcset' => wp_get_attachment_image_srcset($attachment_id, 'large') ?: '',
            'sizes' => wp_get_attachment_image_sizes($attachment_id, 'large') ?: '',
            'width' => (int) ($metadata['width'] ?? 0),
            'height' => (int) ($metadata['height'] ?? 0),
        ];
    }

    public static function get_listing_category_hierarchy($object)
    {
        $post_id = isset($object['id']) ? (int) $object['id'] : 0;
        if (!$post_id) {
            return [];
        }

        $terms = wp_get_object_terms($post_id, 'listing_category');
        if (is_wp_error($terms)) {
            return [];
        }

        return array_map(static function ($term) {
            return [
                'id' => (int) $term->term_id,
                'name' => $term->name,
                'slug' => $term->slug,
                'parent' => (int) $term->parent,
                'taxonomy' => 'listing_category',
            ];
        }, $terms);
    }

    private static function listing_category_data()
    {
        static $data = null;
        if ($data === null) {
            $file = C767_PLUGIN_DIR . 'data/category-taxonomy.json';
            $decoded = is_readable($file) ? json_decode(file_get_contents($file), true) : null;
            $data = is_array($decoded) ? $decoded : [];
        }
        return $data;
    }

    /**
     * Add the approved industry expansion after an in-place plugin update.
     * Existing terms and any legacy slug differences are left as they are.
     */
    public static function add_listing_industry_terms()
    {
        if (get_option(self::LISTING_INDUSTRY_EXPANSION_OPTION)) {
            return;
        }

        $taxonomy = self::listing_category_data();
        if (!$taxonomy) {
            return;
        }
        $terms = get_terms([
            'taxonomy' => 'listing_category',
            'hide_empty' => false,
            'update_term_meta_cache' => false,
        ]);
        if (is_wp_error($terms)) {
            return;
        }

        $ids_by_slug = [];
        foreach ($terms as $term) {
            $ids_by_slug[$term->slug] = (int) $term->term_id;
        }

        $remaining = array_fill_keys(self::NEW_LISTING_INDUSTRIES, true);
        foreach ($taxonomy as $category) {
            $industries = array_filter($category['industries'], static function ($industry) use ($remaining) {
                return isset($remaining[$industry['slug']]);
            });
            if (!$industries) {
                continue;
            }
            $parent_id = $ids_by_slug[$category['slug']] ?? 0;
            if (!$parent_id) {
                $parent_id = self::insert_listing_category_term($category);
                if ($parent_id && !empty($category['icon'])) {
                    update_term_meta($parent_id, 'c767_icon', $category['icon']);
                }
            }
            if (!$parent_id) {
                continue;
            }
            foreach ($industries as $industry) {
                if (isset($ids_by_slug[$industry['slug']]) || self::insert_listing_category_term($industry, $parent_id)) {
                    unset($remaining[$industry['slug']]);
                }
            }
        }
        if (!$remaining) {
            update_option(self::LISTING_INDUSTRY_EXPANSION_OPTION, 1, false);
        }
    }

    private static function insert_listing_category_term(array $term, $parent_id = 0)
    {
        $created = wp_insert_term($term['label'], 'listing_category', [
            'slug' => $term['slug'],
            'parent' => $parent_id,
        ]);
        if (!is_wp_error($created)) {
            return (int) $created['term_id'];
        }

        // Another request can add the same term while the upgrade is running.
        $existing = get_term_by('slug', $term['slug'], 'listing_category');
        return $existing && !is_wp_error($existing) ? (int) $existing->term_id : 0;
    }

    /**
     * One-time data migration (option-flagged so it only ever runs once).
     *
     * Before 1.0.1, the listing submit/update endpoints passed the wizard's
     * raw *industry* slug to wp_set_object_terms(), and when that term
     * didn't exist yet WordPress created it as a brand-new TOP-LEVEL term
     * named after the slug — e.g. a top-level "accounting-and-bookkeeping"
     * sitting next to Services/Products/Rentals, which then showed up as a
     * major category on the directory page and the homepage pills.
     *
     * This walks data/category-taxonomy.json and, for every
     * listing_category term whose slug is an industry slug, moves it under
     * its canonical parent category and restores its proper
     * label ("Accounting & Bookkeeping" instead of the raw slug). Existing
     * listing assignments are preserved — the term keeps its ID, only its
     * parent and name change.
     */
    public static function cleanup_stray_industry_terms()
    {
        if (get_option('c767_stray_industry_cleanup_2')) {
            return;
        }
        // Don't burn the one-shot flag before the taxonomy JSON is readable.
        $taxonomy = self::listing_category_data();
        if (!$taxonomy) {
            return;
        }

        // industry slug => ['label' => ..., 'parent_slug' => ..., 'parent_label' => ...]
        $industry_map = [];
        foreach ($taxonomy as $cat) {
            foreach ($cat['industries'] ?? [] as $industry) {
                if (!empty($industry['slug'])) {
                    $industry_map[$industry['slug']] = [
                        'label' => $industry['label'] ?? $industry['slug'],
                        'parent_slug' => $cat['slug'] ?? '',
                        'parent_label' => $cat['label'] ?? '',
                    ];
                }
            }
        }

        $terms = get_terms([
            'taxonomy' => 'listing_category',
            'hide_empty' => false,
        ]);
        if (is_wp_error($terms)) {
            return; // Taxonomy not ready yet; retry on the next request.
        }

        foreach ($terms as $term) {
            if (!isset($industry_map[$term->slug])) {
                continue; // A parent category or non-canonical term — leave it alone.
            }
            $info = $industry_map[$term->slug];

            $parent = get_term_by('slug', $info['parent_slug'], 'listing_category');
            if ($parent && !is_wp_error($parent)) {
                $parent_id = (int) $parent->term_id;
            } else {
                $created = wp_insert_term($info['parent_label'], 'listing_category', [
                    'slug' => $info['parent_slug'],
                ]);
                if (is_wp_error($created)) {
                    continue;
                }
                $parent_id = (int) $created['term_id'];
            }

            wp_update_term($term->term_id, 'listing_category', [
                'parent' => $parent_id,
                'name' => $info['label'],
            ]);

            // Listings assigned only to the stray industry term were
            // invisible to the directory's top-level category filter —
            // give them the parent category term as well.
            $posts = get_objects_in_term($term->term_id, 'listing_category');
            if (!is_wp_error($posts)) {
                foreach ($posts as $post_id) {
                    wp_set_object_terms($post_id, [$parent_id], 'listing_category', true);
                }
            }
        }

        // clean_taxonomy_cache() runs inside wp_update_term(), but the
        // hierarchy option can stay stale within this request — refresh it
        // so the very next term query already sees the new parents.
        delete_option('listing_category_children');

        update_option('c767_stray_industry_cleanup_2', 1);
    }

    /**
     * One-time repair for existing categorized listings. Each listing keeps
     * its canonical industry and also receives that industry's parent term;
     * the child slug is mirrored to meta for resilient REST mapping.
     */
    public static function repair_listing_category_assignments()
    {
        if (get_option('c767_listing_category_assignment_repair_1')) {
            return;
        }
        $taxonomy = self::listing_category_data();
        if (!$taxonomy) {
            return;
        }
        $industry_parent_slugs = [];
        foreach ($taxonomy as $category) {
            foreach ($category['industries'] ?? [] as $industry) {
                if (!empty($industry['slug']) && !empty($category['slug'])) {
                    $industry_parent_slugs[$industry['slug']] = $category['slug'];
                }
            }
        }
        $listing_ids = get_posts(['post_type' => 'listing', 'post_status' => 'any', 'numberposts' => -1, 'fields' => 'ids']);
        foreach ($listing_ids as $listing_id) {
            $terms = wp_get_post_terms($listing_id, 'listing_category');
            if (is_wp_error($terms)) {
                continue;
            }
            foreach ($terms as $term) {
                if (!isset($industry_parent_slugs[$term->slug])) {
                    continue;
                }
                $parent = get_term_by('slug', $industry_parent_slugs[$term->slug], 'listing_category');
                if ($parent && !is_wp_error($parent)) {
                    wp_set_object_terms($listing_id, [(int) $parent->term_id], 'listing_category', true);
                }
                update_post_meta($listing_id, 'category_slug', $term->slug);
                break;
            }
        }
        update_option('c767_listing_category_assignment_repair_1', 1);
    }

    public static function register_post_types()
    {
        register_post_type('listing', [
            'label' => 'Listings',
            'labels' => [
                'name' => 'Listings',
                'singular_name' => 'Listing',
                'add_new_item' => 'Add New Listing',
                'edit_item' => 'Edit Listing',
                'all_items' => 'All Listings',
                'menu_name' => 'Directory',
            ],
            'public' => true,
            'has_archive' => true,
            'rewrite' => ['slug' => 'listings'],
            'show_in_rest' => true,
            'rest_base' => 'listing',
            'menu_icon' => 'dashicons-store',
            'supports' => ['title', 'editor', 'thumbnail', 'author', 'custom-fields'],
        ]);

        register_post_type('uniform_template', [
            'label' => 'Uniform Templates',
            'labels' => [
                'name' => 'Uniform Templates',
                'singular_name' => 'Uniform Template',
                'add_new_item' => 'Add New Template',
                'edit_item' => 'Edit Template',
                'all_items' => 'All Templates',
                'menu_name' => 'Uniform Studio',
            ],
            'public' => true,
            'has_archive' => false,
            'rewrite' => ['slug' => 'uniform-templates'],
            'show_in_rest' => true,
            'rest_base' => 'uniform_template',
            'menu_icon' => 'dashicons-tshirt',
            'supports' => ['title', 'editor', 'thumbnail'],
        ]);

        // Product Configurator — admin-managed product types for the shop's
        // Product Customizer (src/pages/ProductCustomizerPage.jsx). Each
        // entry controls what the customizer shows for that product: base
        // price, an optional 3D model, the garment color palette, printing
        // techniques, and — via the `zones` repeater in class-meta-fields.php
        // — exactly which placements exist and what can be customized on
        // each one (text/logo/recolor), replacing what used to be hardcoded
        // in the frontend's src/data/customizer.js.
        register_post_type('product_type', [
            'label' => 'Product Types',
            'labels' => [
                'name' => 'Product Types',
                'singular_name' => 'Product Type',
                'add_new_item' => 'Add New Product Type',
                'edit_item' => 'Edit Product Type',
                'all_items' => 'All Product Types',
                'menu_name' => 'Product Configurator',
            ],
            'public' => false,
            'show_ui' => true,
            'show_in_menu' => true,
            'menu_icon' => 'dashicons-art',
            'has_archive' => false,
            'show_in_rest' => true,
            'rest_base' => 'product_type',
            'supports' => ['title', 'thumbnail', 'page-attributes'],
            'capability_type' => 'post',
        ]);

        register_post_type('uniform_quote', [
            'label' => 'Uniform Quote Requests',
            'labels' => [
                'name' => 'Quote Requests',
                'singular_name' => 'Quote Request',
                'all_items' => 'Quote Requests',
                'menu_name' => 'Quote Requests',
            ],
            'public' => false,
            'show_ui' => true,
            'show_in_menu' => 'edit.php?post_type=uniform_template',
            'show_in_rest' => false,
            'supports' => ['title'],
            'capability_type' => 'post',
        ]);

        register_post_type('product_quote', [
            'label' => 'Custom Product Orders',
            'labels' => [
                'name' => 'Custom Product Orders',
                'singular_name' => 'Custom Product Order',
                'all_items' => 'Custom Product Orders',
                'menu_name' => 'Custom Orders',
            ],
            'public' => false,
            'show_ui' => true,
            'menu_icon' => 'dashicons-art',
            'show_in_menu' => true,
            'show_in_rest' => false,
            'supports' => ['title'],
            'capability_type' => 'post',
        ]);

        // Booking requests submitted through a listing's public "Request a
        // booking" form (only shown when that listing's owner has switched
        // on `booking_enabled` from their dashboard — see
        // class-rest-bookings.php). Not shown in wp/v2 REST or the public
        // site at all; owners see their own requests through
        // GET /connect767/v1/bookings/mine, admins through this post list.
        register_post_type('booking', [
            'label' => 'Booking Requests',
            'labels' => [
                'name' => 'Booking Requests',
                'singular_name' => 'Booking Request',
                'all_items' => 'Booking Requests',
                'menu_name' => 'Bookings',
            ],
            'public' => false,
            'show_ui' => true,
            'show_in_menu' => 'edit.php?post_type=listing',
            'show_in_rest' => false,
            'supports' => ['title'],
            'capability_type' => 'post',
        ]);

        // Marketplace: sellable items any listing owner adds from
        // their dashboard (class-rest-vendor-products.php). "Platform
        // collects" model — payment goes to this site's own Stripe account
        // (the same one Shop checkout and Classified listing fees already
        // use), not a per-vendor Stripe Connect account; the site owner
        // pays vendors out separately, outside the app. vendor_order
        // exists purely so both the vendor and the site admin can see what
        // sold for that manual payout bookkeeping.
        register_post_type('vendor_product', [
            'label' => 'Vendor Products',
            'labels' => [
                'name' => 'Vendor Products',
                'singular_name' => 'Vendor Product',
                'all_items' => 'Vendor Products',
                'menu_name' => 'Vendor Products',
            ],
            'public' => false,
            'show_ui' => true,
            'show_in_menu' => 'edit.php?post_type=listing',
            'show_in_rest' => false,
            'supports' => ['title'],
            'capability_type' => 'post',
        ]);

        register_post_type('vendor_order', [
            'label' => 'Vendor Orders',
            'labels' => [
                'name' => 'Vendor Orders',
                'singular_name' => 'Vendor Order',
                'all_items' => 'Vendor Orders',
                'menu_name' => 'Vendor Orders',
            ],
            'public' => false,
            'show_ui' => true,
            'show_in_menu' => 'edit.php?post_type=listing',
            'show_in_rest' => false,
            'supports' => ['title'],
            'capability_type' => 'post',
        ]);

        register_post_type(self::PRODUCT_REVIEW, [
            'label' => 'Product Reviews',
            'labels' => [
                'name' => 'Product Reviews',
                'singular_name' => 'Product Review',
                'all_items' => 'Product Reviews',
                'menu_name' => 'Product Reviews',
            ],
            'public' => false,
            'show_ui' => true,
            'show_in_menu' => 'edit.php?post_type=listing',
            'show_in_rest' => false,
            'supports' => ['title', 'editor'],
            'capability_type' => 'post',
        ]);
    }

    public static function register_taxonomies()
    {
        register_taxonomy('listing_category', 'listing', [
            'label' => 'Listing Categories',
            'labels' => [
                'name' => 'Categories',
                'singular_name' => 'Category',
            ],
            'hierarchical' => true,
            'show_in_rest' => true,
            'rest_base' => 'listing_category',
            'rewrite' => ['slug' => 'listing-category'],
        ]);

        register_taxonomy('uniform_sport', 'uniform_template', [
            'label' => 'Sports',
            'labels' => [
                'name' => 'Sports',
                'singular_name' => 'Sport',
            ],
            'hierarchical' => true,
            'show_in_rest' => true,
            'rest_base' => 'uniform_sport',
            'rewrite' => ['slug' => 'sport'],
        ]);
    }

    /**
     * Lets the frontend query GET /wp/v2/listing?featured=true for the
     * homepage's featured-listings section (see repository.js:getFeaturedListings).
     */
    public static function register_query_vars()
    {
        add_filter('rest_listing_query', function ($args, $request) {
            $featured = $request->get_param('featured');
            if ($featured !== null) {
                $is_featured = filter_var($featured, FILTER_VALIDATE_BOOLEAN);
                if ($is_featured) {
                    $args['meta_query'][] = [
                        'relation' => 'OR',
                        [
                            'relation' => 'AND',
                            [
                                'key' => 'featured',
                                'value' => '1',
                                'compare' => '=',
                            ],
                            [
                                'relation' => 'OR',
                                [
                                    'key' => 'featured_until',
                                    'compare' => 'NOT EXISTS',
                                ],
                                [
                                    'key' => 'featured_until',
                                    'value' => '',
                                    'compare' => '=',
                                ],
                                [
                                    'key' => 'featured_until',
                                    'value' => current_time('Y-m-d'),
                                    'compare' => '>=',
                                    'type' => 'DATE',
                                ],
                            ],
                        ],
                        [
                            'key' => 'tier',
                            'value' => 'Featured',
                            'compare' => '=',
                        ],
                    ];
                } else {
                    $args['meta_query'][] = [
                        'key' => 'featured',
                        'value' => '0',
                        'compare' => '=',
                    ];
                }
            }

            // Core WordPress search only checks title/content/excerpt. Mark
            // listing REST searches for the SQL expansion below so every
            // public profile attribute and category term participates too.
            $directory_search = sanitize_text_field((string) $request->get_param('search'));
            if ($directory_search !== '') {
                $args['c767_directory_search'] = $directory_search;
                unset($args['s']);
            }
            return $args;
        }, 10, 2);
    }

    /**
     * Expand /wp/v2/listing?search=... to all public profile text stored in
     * post meta plus listing-category names, slugs, and aliases. Each word must occur
     * somewhere in the profile, while punctuation in phones, email addresses,
     * URLs, and other values is preserved and searchable.
     */
    public static function expand_listing_search($search_sql, $query)
    {
        global $wpdb;

        $raw_search = $query->get('c767_directory_search');
        if (!$raw_search || $query->get('post_type') !== 'listing') {
            return $search_sql;
        }

        // One source of truth with the registered listing-profile fields.
        // This includes nested JSON text such as gallery alt text and review
        // content, and automatically covers public fields added in future.
        $searchable_meta = C767_Meta_Fields::searchable_listing_fields();
        $meta_keys_sql = implode(', ', array_map(function ($key) {
            return "'" . esc_sql($key) . "'";
        }, $searchable_meta));

        $industry_aliases = [];
        foreach (self::listing_category_data() as $category) {
            foreach ($category['industries'] as $industry) {
                if (!empty($industry['searchAliases'])) {
                    $industry_aliases[$industry['slug']] = $industry['searchAliases'];
                }
            }
        }
        $terms = preg_split('/\s+/u', trim($raw_search), -1, PREG_SPLIT_NO_EMPTY);
        $term_clauses = [];

        foreach ($terms as $term) {
            $like = '%' . $wpdb->esc_like($term) . '%';
            $alias_slugs = [];
            foreach ($industry_aliases as $slug => $aliases) {
                foreach ($aliases as $alias) {
                    if (stripos($alias, $term) !== false) {
                        $alias_slugs[] = $slug;
                        break;
                    }
                }
            }
            $alias_sql = '';
            if ($alias_slugs) {
                $placeholders = implode(', ', array_fill(0, count($alias_slugs), '%s'));
                $alias_sql = " OR c767_t.slug IN ({$placeholders})";
            }

            // Boolean values are stored as 1/0, but visitors search for the
            // visible meaning of those attributes rather than the digit 1.
            $semantic_attributes = [
                'verified' => 'verified',
                'featured' => 'featured',
                'booking_enabled' => 'booking available accepts bookings',
            ];
            $semantic_keys = [];
            foreach ($semantic_attributes as $key => $label) {
                if (stripos($label, $term) !== false) {
                    $semantic_keys[] = "'" . esc_sql($key) . "'";
                }
            }
            $semantic_sql = '';
            if ($semantic_keys) {
                $semantic_sql = " OR EXISTS (
                    SELECT 1 FROM {$wpdb->postmeta} c767_attr
                    WHERE c767_attr.post_id = {$wpdb->posts}.ID
                      AND c767_attr.meta_key IN (" . implode(', ', $semantic_keys) . ")
                      AND LOWER(c767_attr.meta_value) IN ('1', 'true', 'yes', 'on')
                )";
            }

            $term_clauses[] = $wpdb->prepare(
                "({$wpdb->posts}.post_title LIKE %s
                    OR {$wpdb->posts}.post_content LIKE %s
                    OR {$wpdb->posts}.post_excerpt LIKE %s
                    OR {$wpdb->posts}.post_name LIKE %s
                    OR EXISTS (
                        SELECT 1 FROM {$wpdb->postmeta} c767_pm
                        WHERE c767_pm.post_id = {$wpdb->posts}.ID
                          AND c767_pm.meta_key IN ({$meta_keys_sql})
                          AND c767_pm.meta_value LIKE %s
                    )
                    OR EXISTS (
                        SELECT 1
                        FROM {$wpdb->term_relationships} c767_tr
                        INNER JOIN {$wpdb->term_taxonomy} c767_tt
                            ON c767_tt.term_taxonomy_id = c767_tr.term_taxonomy_id
                        INNER JOIN {$wpdb->terms} c767_t
                            ON c767_t.term_id = c767_tt.term_id
                        WHERE c767_tr.object_id = {$wpdb->posts}.ID
                          AND c767_tt.taxonomy = 'listing_category'
                          AND (c767_t.name LIKE %s OR c767_t.slug LIKE %s{$alias_sql})
                    ){$semantic_sql})",
                array_merge(array_fill(0, 7, $like), $alias_slugs)
            );
        }

        if (!$term_clauses) {
            return $search_sql;
        }

        return ' AND ' . implode(' AND ', $term_clauses);
    }
}
