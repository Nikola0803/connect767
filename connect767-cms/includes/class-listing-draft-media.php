<?php
/**
 * Media changes for locked, owner-checked draft/submission writes.
 * A missing media field means unchanged. A supplied gallery is an ordered
 * manifest of URLs already on this listing and indices into gallery[].
 */
if (!defined('ABSPATH')) {
    exit;
}

final class C767_Listing_Draft_Media
{
    private const SOURCE = '_c767_draft_upload';
    private const DIRECTORY = 'c767-listing-media';
    private static $batches = [];

    public static function init()
    {
        add_action('wp_scheduled_delete', [__CLASS__, 'sweep']);
        add_action('transition_post_status', [__CLASS__, 'on_publish'], 10, 3);
        add_action('before_delete_post', [__CLASS__, 'protect_orphans'], 10, 2);
        // Old uploads may still be 'inherit'. Keep them out of public media
        // collections as well as individual REST, embed and attachment pages.
        add_filter('rest_attachment_query', static function ($args) {
            if (!current_user_can('edit_others_posts')) {
                $args['c767_public_media'] = true;
            }
            return $args;
        });
        add_filter('posts_where', [__CLASS__, 'public_media_where'], 10, 2);
        add_filter('rest_request_before_callbacks', [__CLASS__, 'protect_media'], 10, 3);
        add_action('template_redirect', static function () {
            if (is_attachment() && self::restricted(get_queried_object_id())) {
                nocache_headers();
                wp_die('Not found.', '', ['response' => 404]);
            }
        }, 1);
    }

    public static function public_media_where($where, $query)
    {
        global $wpdb;
        if ($query->get('c767_public_media')) {
            $where .= " AND NOT EXISTS (SELECT 1 FROM {$wpdb->posts} AS c767_parent
                WHERE c767_parent.ID = {$wpdb->posts}.post_parent
                AND c767_parent.post_type = 'listing'
                AND (c767_parent.post_status <> 'publish' OR c767_parent.post_password <> ''))";
        }
        return $where;
    }

    private static function restricted($id)
    {
        $attachment = $id ? get_post($id) : null;
        if (!$attachment || $attachment->post_type !== 'attachment' || current_user_can('edit_others_posts')) {
            return false;
        }
        $parent = $attachment->post_parent ? get_post($attachment->post_parent) : null;
        return ($parent && $parent->post_type === 'listing'
            && ($parent->post_status !== 'publish' || $parent->post_password !== ''))
            || ($attachment->post_status === 'private' && get_post_meta($id, self::SOURCE, true));
    }

    public static function protect_media($result, $handler, $request)
    {
        if (preg_match('#^/wp/v2/media/(\d+)(?:/|$)#i', $request->get_route(), $match)
            && (self::restricted((int) $match[1]) || self::restricted((int) $request->get_param('id')))) {
            return new WP_Error('rest_post_invalid_id', 'Not found.', ['status' => 404]);
        }
        return $result;
    }

    public static function protect_orphans($id, $post)
    {
        // Core reparents legacy 'inherit' attachments to zero at deletion,
        // which otherwise makes unpublished photos discoverable.
        if ($post->post_type === 'listing' && $post->post_status !== 'publish') {
            foreach (self::children($id, 'inherit') as $child) {
                wp_update_post(['ID' => $child, 'post_status' => 'private']);
            }
        }
    }

    private static function children($post_id, $status)
    {
        return get_posts([
            'post_type' => 'attachment', 'post_parent' => $post_id,
            'post_status' => $status, 'fields' => 'ids', 'numberposts' => -1,
        ]);
    }

    public static function on_publish($to, $from, $post)
    {
        if ($post->post_type !== 'listing' || $to !== 'publish' || $post->post_password !== '') {
            return;
        }
        $id = $post->ID;
        $cover = (int) get_post_thumbnail_id($id);
        $urls = array_column(C767_REST_Listings::listing_media_gallery($id), 'url');
        $urls[] = get_post_meta($id, 'logo', true);
        foreach (self::children($id, 'private') as $child) {
            if (get_post_meta($child, self::SOURCE, true)
                && ((int) $child === $cover || in_array(wp_get_attachment_url($child), $urls, true))) {
                wp_update_post(['ID' => $child, 'post_status' => 'inherit', 'post_author' => $post->post_author]);
            }
        }
    }

    private static function invalid()
    {
        return new WP_Error('c767_invalid_draft_media', 'Check the selected photos and try again.', ['status' => 400]);
    }

    private static function failed()
    {
        return new WP_Error('c767_draft_media_failed', 'The photos could not be saved. Please try again.', ['status' => 500]);
    }

    private static function gallery_plan($manifest, $current, $uploads)
    {
        if (!is_array($manifest) || array_values($manifest) !== $manifest) {
            return self::invalid();
        }
        $available = array_column($current, null, 'url');
        $plan = [];
        foreach ($manifest as $entry) {
            if (!is_array($entry) || array_diff(array_keys($entry), ['url', 'upload', 'alt'])
                || (array_key_exists('alt', $entry) && !is_string($entry['alt']))
                || array_key_exists('url', $entry) === array_key_exists('upload', $entry)) {
                return self::invalid();
            }
            if (array_key_exists('url', $entry)) {
                $url = $entry['url'];
                // Never use arbitrary client-provided URLs or attachment IDs.
                if (!is_string($url) || !isset($available[$url])) {
                    return self::invalid();
                }
                $alt = $available[$url]['alt'];
                unset($available[$url]);
            } else {
                $index = $entry['upload'];
                if (!is_int($index) || !isset($uploads[$index])) {
                    return self::invalid();
                }
                $alt = pathinfo($uploads[$index]['name'], PATHINFO_FILENAME);
                unset($uploads[$index]);
            }
            $entry['alt'] = sanitize_text_field($entry['alt'] ?? $alt);
            $plan[] = $entry;
        }
        // An incomplete multipart body (e.g. max_file_uploads) must fail.
        return $uploads ? self::invalid() : $plan;
    }

    private static function plan($post_id, $request, $uploads)
    {
        $raw = $request->get_param('media');
        // json_decode(..., true) maps both {} and [] to an empty PHP array.
        // Only a genuine empty list is an instruction to clear the gallery.
        if (is_string($raw) || $request->is_json_content_type()) {
            $document = is_string($raw) ? json_decode($raw) : json_decode($request->get_body());
            $input = is_string($raw) ? $document : ($document->media ?? null);
            if ((is_string($raw) || (is_object($document) && property_exists($document, 'media')))
                && (!is_object($input) || (property_exists($input, 'gallery') && !is_array($input->gallery)))) {
                return self::invalid();
            }
        }
        $media = is_string($raw) ? json_decode($raw, true) : ($raw ?? []);
        if (!is_array($media) || array_diff(array_keys($media), ['logo', 'coverPhoto', 'gallery'])) {
            return self::invalid();
        }

        $meta = [];
        foreach (['logo' => 'removeLogo', 'coverPhoto' => 'removeCover'] as $slot => $flag) {
            $uploaded = isset($uploads[$slot]);
            $value = $request->get_param($flag);
            if ($value !== null && !rest_is_boolean($value)) {
                return self::invalid();
            }
            $remove = rest_sanitize_boolean($value);
            $mode = array_key_exists($slot, $media) ? $media[$slot] : ($remove ? 'remove' : ($uploaded ? 'replace' : 'keep'));
            if (!in_array($mode, ['keep', 'remove', 'replace'], true)
                || ($mode === 'replace') !== $uploaded || ($remove && $mode !== 'remove')) {
                return self::invalid();
            }
            if ($mode === 'remove') {
                $keys = $slot === 'logo'
                    ? ['logo', 'logo_position', 'logo_zoom']
                    : ['_thumbnail_id', 'cover_position', 'cover_zoom', 'cover_fit'];
                $meta += array_fill_keys($keys, null);
            }
        }

        $form = $request->get_param('form');
        $form = is_string($form) ? json_decode($form, true) : $form;
        foreach ([
            'logoPosition' => ['logo_position', 'sanitize_position'],
            'logoZoom' => ['logo_zoom', 'sanitize_zoom'],
            'coverPosition' => ['cover_position', 'sanitize_position'],
            'coverZoom' => ['cover_zoom', 'sanitize_zoom'],
            'coverFit' => ['cover_fit', 'sanitize_cover_fit'],
        ] as $key => [$field, $validator]) {
            $value = $form[$key] ?? $request->get_param($key);
            if ($value !== null && !array_key_exists($field, $meta)) {
                if (!is_scalar($value) || is_bool($value)) {
                    return self::invalid();
                }
                $meta[$field] = C767_REST_Listings::$validator($key === 'coverFit' && $value === 'cover' ? 'manual-cover' : $value);
            }
        }

        $legacy = $request->get_param('existingGallery');
        $gallery_files = $uploads['gallery'] ?? [];
        if (!array_key_exists('gallery', $media) && $legacy === null && !$gallery_files) {
            return [$meta, null];
        }
        $existing = C767_REST_Listings::listing_media_gallery($post_id);
        if (array_key_exists('gallery', $media)) {
            $manifest = $media['gallery'];
        } else {
            $manifest = $legacy === null ? $existing : (is_string($legacy) && is_array(json_decode($legacy)) ? json_decode($legacy, true) : null);
            if (!is_array($manifest)) {
                return self::invalid();
            }
            foreach (array_keys($gallery_files) as $index) {
                $manifest[] = ['upload' => $index];
            }
        }
        $gallery = self::gallery_plan($manifest, $existing, $gallery_files);
        return is_wp_error($gallery) ? $gallery : [$meta, $gallery];
    }

    /**
     * The parent owns the transaction and calls finish() after commit/rollback.
     * A pre-registration insert without a transaction has no existing media.
     */
    public static function save($post_id, WP_REST_Request $request, $new_standalone = false)
    {
        $files = $request->get_file_params();
        if (array_diff(array_keys($files), ['logo', 'coverPhoto', 'gallery'])) {
            return self::invalid();
        }
        $validated = C767_REST_Listings::listing_media_uploads($files);
        if (is_wp_error($validated)) {
            return $validated;
        }
        $uploads = [];
        foreach ($validated as ['field' => $slot, 'file' => $file]) {
            $bytes = filesize($file['tmp_name']);
            $limit = wp_max_upload_size();
            $mime = wp_get_image_mime($file['tmp_name']);
            $extension = wp_check_filetype(sanitize_file_name($file['name']));
            if (!$bytes || $bytes !== (int) $file['size'] || ($limit && $bytes > $limit)
                || $mime !== $extension['type'] || !in_array($mime, ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], true)
                || !wp_getimagesize($file['tmp_name'])) {
                return self::invalid();
            }
            $uploads[$slot][] = $file;
        }
        $plan = self::plan($post_id, $request, $uploads);
        if (is_wp_error($plan)) {
            return $plan;
        }
        [$meta, $gallery] = $plan;

        $success = false;
        try {
            $urls = [];
            if ($uploads) {
                require_once ABSPATH . 'wp-admin/includes/image.php';
                require_once ABSPATH . 'wp-admin/includes/file.php';
                require_once ABSPATH . 'wp-admin/includes/media.php';
            }
            foreach ($uploads as $slot => $batch) {
                foreach ($batch as $index => $file) {
                    $attachment = self::stage($post_id, $slot, $index, $file);
                    if (is_wp_error($attachment)) {
                        return $attachment;
                    }
                    $url = esc_url_raw((string) wp_get_attachment_url($attachment));
                    if (!$url || ($slot === 'coverPhoto' && !wp_get_attachment_image($attachment, 'thumbnail'))) {
                        return self::failed();
                    }
                    if ($slot === 'logo') {
                        $meta['logo'] = $url;
                    } elseif ($slot === 'coverPhoto') {
                        $meta['_thumbnail_id'] = (string) $attachment;
                    } else {
                        $urls[$index] = $url;
                    }
                }
            }
            if ($gallery !== null) {
                $ordered = [];
                foreach ($gallery as $item) {
                    $url = $item['url'] ?? $urls[$item['upload']];
                    if (isset($ordered[$url])) {
                        return self::invalid();
                    }
                    $ordered[$url] = ['url' => $url, 'alt' => $item['alt']];
                }
                $meta['gallery'] = wp_json_encode(array_values($ordered));
                if ($meta['gallery'] === false) {
                    return self::failed();
                }
            }
            $saved = C767_REST_Listings::save_listing_media_meta($post_id, $meta);
            if (is_wp_error($saved)) {
                return $saved;
            }
            $success = true;
            return true;
        } finally {
            if ($new_standalone) {
                if (!$success) {
                    self::discard_new($post_id);
                }
                self::finish($success);
            }
        }
    }

    private static function stage($post_id, $slot, $index, $file)
    {
        $hash = hash_file('sha256', $file['tmp_name']);
        if (!$hash) {
            return self::failed();
        }
        // The owner and canonical post have been locked before entry. Even
        // a new request ID carrying an already accepted file can reuse it.
        $source = $slot . ':' . $index . ':' . $hash;
        $matching = get_posts([
            'post_parent' => $post_id, 'post_type' => 'attachment', 'post_status' => ['private', 'inherit'],
            'meta_key' => self::SOURCE, 'meta_value' => $source, 'numberposts' => 1, 'fields' => 'ids',
        ]);
        if ($matching && is_file((string) get_attached_file($matching[0]))) {
            return $matching[0];
        }

        if (!isset(self::$batches[$post_id])) {
            $base = wp_get_upload_dir();
            $key = bin2hex(random_bytes(16));
            $root = $base['basedir'] . '/' . self::DIRECTORY;
            $marker = $root . '/.pending-' . $key;
            if (empty($base['basedir']) || !empty($base['error']) || is_link($root) || !wp_mkdir_p($root)
                || (!file_exists($root . '/index.html') && !@touch($root . '/index.html')) || !@touch($marker)) {
                return self::failed();
            }
            self::$batches[$post_id] = ['key' => $key, 'marker' => $marker, 'attachments' => []];
        }
        $batch = &self::$batches[$post_id];
        $directory = static function ($paths) use ($batch) {
            $paths['subdir'] = '/' . self::DIRECTORY . '/' . $batch['key'];
            $paths['path'] = $paths['basedir'] . $paths['subdir'];
            $paths['url'] = $paths['baseurl'] . $paths['subdir'];
            return $paths;
        };
        // Give each upload a non-guessable path, independent of title, owner
        // and original file name. The WordPress library entry stays private.
        $file['name'] = bin2hex(random_bytes(16)) . '.' . strtolower(pathinfo($file['name'], PATHINFO_EXTENSION));
        // Logos and gallery photos use their full URLs. Keep the standard
        // library previews and any custom site sizes. Covers use WordPress
        // srcset on directory cards, including the high-resolution variants.
        $sizes = static function ($sizes, $metadata, $attachment_id) use ($post_id, $source, $slot) {
            if ($slot !== 'coverPhoto' && (int) wp_get_post_parent_id($attachment_id) === (int) $post_id
                && get_post_meta($attachment_id, self::SOURCE, true) === $source) {
                unset(
                    $sizes['1536x1536'], $sizes['2048x2048'],
                    $sizes['woocommerce_thumbnail'], $sizes['woocommerce_single'], $sizes['woocommerce_gallery_thumbnail'],
                    $sizes['shop_catalog'], $sizes['shop_single'], $sizes['shop_thumbnail']
                );
            }
            return $sizes;
        };
        add_filter('upload_dir', $directory);
        add_filter('intermediate_image_sizes_advanced', $sizes, 10, 3);
        try {
            $id = media_handle_sideload($file, $post_id, 'Listing photo', [
                'post_content' => '', 'post_status' => 'private', 'meta_input' => [self::SOURCE => $source],
            ]);
        } finally {
            remove_filter('intermediate_image_sizes_advanced', $sizes);
            remove_filter('upload_dir', $directory);
        }
        if (is_wp_error($id) || !$id) {
            return self::failed();
        }
        $batch['attachments'][] = $id;
        if ((int) wp_get_post_parent_id($id) !== (int) $post_id || get_post_meta($id, self::SOURCE, true) !== $source
            || !get_attached_file($id) || !wp_get_attachment_metadata($id)) {
            return self::failed();
        }
        return $id;
    }

    /** Only for a just-created listing whose registration/submission failed. */
    public static function discard_new($post_id)
    {
        global $wpdb;
        foreach (self::children($post_id, 'private') as $id) {
            if (!get_post_meta($id, self::SOURCE, true)) {
                continue;
            }
            $url = (string) wp_get_attachment_url($id);
            if (!$url) {
                continue;
            }
            // Also match resized and original variants referenced by another post.
            $stem = preg_replace('/-(scaled|rotated)$/', '', pathinfo($url, PATHINFO_FILENAME));
            $needle = '%' . $wpdb->esc_like($stem) . '%';
            $other = $wpdb->get_var($wpdb->prepare(
                "SELECT post_id FROM {$wpdb->postmeta} WHERE post_id NOT IN (%d, %d) AND
                 ((meta_key = '_thumbnail_id' AND meta_value = %s) OR meta_value LIKE %s) LIMIT 1",
                $id, $post_id, (string) $id, $needle
            ));
            if (!$other && !$wpdb->last_error && !self::used_in_content($needle, $id, $post_id)) {
                wp_delete_attachment($id, true);
            }
        }
    }

    public static function finish($committed)
    {
        foreach (self::$batches as $batch) {
            if ($committed) {
                wp_delete_file($batch['marker']);
            } else {
                foreach ($batch['attachments'] as $id) {
                    clean_post_cache($id);
                    wp_cache_delete($id, 'posts');
                    wp_cache_delete($id, 'post_meta');
                }
                self::clean_batch($batch['marker'], $batch['key']);
            }
        }
        self::$batches = [];
    }

    /** Crash recovery for files created outside the database transaction. */
    public static function sweep()
    {
        $base = wp_get_upload_dir();
        if (empty($base['basedir']) || !empty($base['error'])) {
            return;
        }
        $root = $base['basedir'] . '/' . self::DIRECTORY;
        foreach (glob($root . '/.pending-*') ?: [] as $marker) {
            if (preg_match('/^\.pending-([a-f0-9]{32})$/D', basename($marker), $match)
                && !is_link($marker) && filemtime($marker) < time() - DAY_IN_SECONDS) {
                self::clean_batch($marker, $match[1]);
            }
        }
    }

    private static function used_in_content($needle, $attachment = 0, $post_id = 0)
    {
        global $wpdb;
        $used = $wpdb->get_var($wpdb->prepare(
            "SELECT ID FROM {$wpdb->posts} WHERE ID NOT IN (%d, %d)
             AND (post_content LIKE %s OR guid LIKE %s) LIMIT 1",
            $attachment, $post_id, $needle, $needle
        ));
        return $used || $wpdb->last_error;
    }

    private static function clean_batch($marker, $key)
    {
        global $wpdb;
        $directory = dirname($marker) . '/' . $key;
        if (is_link($directory) || is_link(dirname($marker))) {
            return;
        }
        // A crash may follow a successful COMMIT. Never remove a referenced
        // upload, including one used by another listing. Fail closed on errors.
        $needle = '%' . $wpdb->esc_like($key) . '%';
        $used = $wpdb->get_var($wpdb->prepare(
            "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_value LIKE %s LIMIT 1",
            $needle
        ));
        if ($wpdb->last_error) {
            return;
        }
        if (!$used && !self::used_in_content($needle) && is_dir($directory)) {
            foreach (glob($directory . '/*') ?: [] as $path) {
                if (is_file($path) && !is_link($path)) {
                    wp_delete_file_from_directory($path, $directory);
                }
            }
            if (!@rmdir($directory)) {
                return;
            }
        }
        wp_delete_file($marker);
    }
}
