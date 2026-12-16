<?php
defined('ABSPATH') || exit;

trait C767_Listing_Draft_Routes
{
    private static function draft_key($value)
    {
        return is_string($value) && preg_match('/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/iD', $value)
            ? strtolower($value) : '';
    }

    private static function invalid_draft()
    {
        return new WP_Error('c767_invalid_draft', 'The draft request is incomplete or malformed. Your account copy was not changed.', ['status' => 400]);
    }

    private static function private_draft_response($data)
    {
        if (is_wp_error($data)) {
            return $data;
        }
        $response = rest_ensure_response($data);
        $response->header('Cache-Control', 'private, no-store');
        return $response;
    }

    public static function private_listing_headers($response, $server, $request)
    {
        if (preg_match('#^/connect767/v1/listings(?:/|$)#', $request->get_route())
            && is_object($response) && method_exists($response, 'header')) {
            $response->header('Cache-Control', 'private, no-store');
            $response->header('Vary', 'Authorization, Cookie', false);
        }
        return $response;
    }

    private static function draft_editable($post)
    {
        $id = $post->ID;
        $setup = get_post_meta($id, self::SUBMISSION_SETUP_META, true);
        return $post->post_status === 'draft' && $post->post_password === ''
            && ($setup === 'awaiting_listing_details' || ($setup === '' && self::listing_draft_stage($post) === 'details'))
            && in_array(get_post_meta($id, 'payment_status', true), ['', 'n/a', 'unpaid'], true)
            && !self::has_pending_classified_upgrade($id)
            && !get_post_meta($id, '_c767_stripe_payment_intent', true)
            && !get_post_meta($id, '_c767_paypal_order_id', true);
    }

    private static function snapshot($post, $row = null)
    {
        $stage = self::listing_draft_stage($post);
        $stored = json_decode((string) get_post_meta($post->ID, self::DRAFT_FORM_META, true), true);
        $form = $stage === 'details' && is_array($stored) ? self::sanitize_server_draft_form($stored) : [];
        $fields = [
            'category' => 'category_slug', 'priceTier' => 'price_tier', 'location' => 'location_display',
            'education' => 'education', 'degreeType' => 'degree_type', 'experienceLevel' => 'experience_level',
            'yearsExperience' => 'years_experience', 'logoPosition' => 'logo_position', 'logoZoom' => 'logo_zoom',
            'coverPosition' => 'cover_position', 'coverZoom' => 'cover_zoom', 'coverFit' => 'cover_fit',
            'phone' => 'phone', 'email' => 'email', 'website' => 'website', 'whatsapp' => 'whatsapp',
            'instagram' => 'instagram', 'facebook' => 'facebook', 'youtube' => 'youtube', 'twitter' => 'twitter',
        ];
        foreach ($fields as $key => $meta_key) {
            $value = get_post_meta($post->ID, $meta_key, true);
            if ($value !== '' && is_scalar($value) && !array_key_exists($key, $form)) {
                $form[$key] = (string) $value;
            }
        }
        foreach (['tags', 'amenities'] as $key) {
            $stored_values = get_post_meta($post->ID, $key, true);
            $values = is_array($stored_values) ? $stored_values : json_decode((string) $stored_values, true);
            $form[$key] = $form[$key] ?? (is_array($values) ? implode(', ', array_filter($values, 'is_string')) : (string) $stored_values);
        }
        $form['businessName'] = $form['businessName'] ?? $post->post_title;
        $form['description'] = $form['description'] ?? $post->post_content;
        $form['tier'] = $form['tier'] ?? (get_post_meta($post->ID, 'tier', true) === 'Classified' ? 'classified' : 'free');
        $form['sellProducts'] = $form['sellProducts'] ?? (get_post_meta($post->ID, 'sell_products', true) === '1');
        $form['logoPreview'] = esc_url_raw((string) get_post_meta($post->ID, 'logo', true));
        $form['photoPreview'] = esc_url_raw((string) get_the_post_thumbnail_url($post->ID, 'large'));
        if (($form['coverFit'] ?? '') === 'manual-cover') {
            $form['coverFit'] = 'cover';
        }
        $form['galleryPreviews'] = [];
        $form['galleryAltByUrl'] = [];
        foreach (self::listing_media_gallery($post->ID) as $item) {
            $form['galleryPreviews'][] = $item['url'];
            $form['galleryAltByUrl'][$item['url']] = $item['alt'] ?? '';
        }
        return [
            'id' => (int) $post->ID, 'status' => $post->post_status, 'stage' => $stage,
            'clientDraftId' => $row->client_id ?? null, 'revision' => (int) ($row->revision ?? 0),
            'operationId' => $row->operation_id ?? '',
            'step' => max(1, min(4, (int) get_post_meta($post->ID, self::DRAFT_STEP_META, true))),
            'form' => $form,
        ];
    }

    private static function conflict($post, $row)
    {
        return new WP_Error('c767_draft_conflict', 'Newer changes found on another device. Review both versions before saving.', [
            'status' => 409, 'current' => self::snapshot($post, $row),
        ]);
    }

    private static function revision($value)
    {
        return (is_int($value) || is_string($value)) && preg_match('/^(0|[1-9][0-9]{0,14})$/D', (string) $value)
            ? (int) $value : -1;
    }

    private static function check_base($request, $post, $row)
    {
        if ((int) $row->listing_id !== (int) $post->ID
            || get_post_meta($post->ID, self::CLIENT_DRAFT_ID_META, true) !== $row->client_id
            || !$row->revision || self::revision($request->get_param('baseRevision')) !== (int) $row->revision) {
            return self::conflict($post, $row);
        }
        return true;
    }

    public static function resume_draft(WP_REST_Request $request)
    {
        $post = self::owned_listing($request);
        if (is_wp_error($post)) {
            return $post;
        }
        $id = (int) $post->ID;
        $owner = (int) $post->post_author;
        $client = (string) get_post_meta($id, self::CLIENT_DRAFT_ID_META, true);
        // Stable key for historical records that predate client IDs. Never accept a replacement from a caller.
        $key = $client ?: substr(hash_hmac('sha256', "listing:$owner:$id", wp_salt('auth')), 0, 32);
        $result = C767_Draft_Sync::transaction(static function () use ($id, $owner, $key, $client) {
            $row = C767_Draft_Sync::lock($owner, $key);
            if (is_wp_error($row)) {
                return $row;
            }
            $post = C767_Draft_Sync::owned_post($owner, $id);
            if (is_wp_error($post)) {
                return $post;
            }
            $stage = self::listing_draft_stage($post);
            if (!$stage || ($row->listing_id && (int) $row->listing_id !== $id)
                || $row->state === 'discarded') {
                return C767_Draft_Sync::unavailable();
            }
            if ($stage === 'details' && (!self::draft_editable($post) || $row->state !== 'open')) {
                return C767_Draft_Sync::unavailable();
            }
            if (!$row->revision && ($stage === 'details' || $client)) {
                $existing = get_post_meta($id, self::CLIENT_DRAFT_ID_META, true);
                if ($existing && $existing !== $key) {
                    return C767_Draft_Sync::unavailable();
                }
                C767_Draft_Sync::put_meta($id, self::CLIENT_DRAFT_ID_META, $key);
                if ($stage === 'details' && self::is_legacy_submission($id)) {
                    C767_Draft_Sync::put_meta($id, self::SUBMISSION_SETUP_META, 'awaiting_listing_details');
                }
                $bound = C767_Draft_Sync::advance($row, $id, $stage === 'details' ? 'open' : 'submitted');
                if (is_wp_error($bound)) {
                    return $bound;
                }
            }
            return self::snapshot($post, $row->revision ? $row : null);
        });
        if (!is_wp_error($result)) {
            do_action('c767_listing_draft_resumed', $id);
        }
        return self::private_draft_response($result);
    }

    public static function lookup_draft(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }
        $key = self::draft_key($request->get_param('clientDraftId'));
        if (!$key) {
            return self::invalid_draft();
        }
        $id = C767_Draft_Sync::transaction(static function () use ($user, $key) {
            $row = C767_Draft_Sync::lock($user->ID, $key);
            if (is_wp_error($row)) {
                return $row;
            }
            if (!$row->listing_id) {
                // Roll back the insert for an unknown ID so lookups never allocate keys.
                return new WP_Error('c767_empty_lookup');
            }
            return $row->state === 'open' ? (int) $row->listing_id : C767_Draft_Sync::unavailable();
        });
        if (is_wp_error($id)) {
            return $id->get_error_code() === 'c767_empty_lookup'
                ? self::private_draft_response(['draft' => null]) : $id;
        }
        $resume = clone $request;
        $resume->set_param('id', $id);
        $found = self::resume_draft($resume);
        if (is_wp_error($found)) {
            return $found;
        }
        $snapshot = $found->get_data();
        return $snapshot['stage'] === 'details' && $snapshot['clientDraftId'] === $key
            ? self::private_draft_response(['draft' => $snapshot]) : C767_Draft_Sync::unavailable();
    }

    public static function delete_draft(WP_REST_Request $request)
    {
        return self::locked_details($request, static function ($post, $row) {
            // Soft discard. Retain identity even if an administrator later empties the trash.
            $trashed = wp_update_post(['ID' => $post->ID, 'post_status' => 'trash'], true);
            if (is_wp_error($trashed) || get_post_status($post->ID) !== 'trash') {
                return C767_Draft_Sync::failure();
            }
            $removed = C767_Draft_Sync::advance($row, $post->ID, 'discarded');
            return is_wp_error($removed) ? $removed : self::private_draft_response([
                'id' => $post->ID, 'revision' => $row->revision, 'discarded' => true,
            ]);
        });
    }

    private static function locked_details($request, callable $callback)
    {
        $post = self::owned_listing($request);
        if (is_wp_error($post)) {
            return $post;
        }
        $key = self::draft_key($request->get_param('clientDraftId'));
        if (!$key) {
            return C767_Draft_Sync::unavailable();
        }
        return C767_Draft_Sync::transaction(static function () use ($request, $post, $key, $callback) {
            $row = C767_Draft_Sync::lock($post->post_author, $key);
            if (is_wp_error($row)) {
                return $row;
            }
            $current = C767_Draft_Sync::owned_post($post->post_author, $post->ID);
            if (is_wp_error($current)) {
                return $current;
            }
            if ($row->state !== 'open' || !self::draft_editable($current) || (int) $row->listing_id !== (int) $current->ID) {
                return C767_Draft_Sync::unavailable();
            }
            $base = self::check_base($request, $current, $row);
            return is_wp_error($base) ? $base : $callback($current, $row);
        });
    }

    private static function validated_draft_form($raw)
    {
        if (is_string($raw)) {
            $raw = json_decode($raw, true, 12);
        }
        if (!is_array($raw) || !$raw || count($raw) > 80) {
            return self::invalid_draft();
        }
        foreach ($raw as $key => $value) {
            if ($key === 'bookingRateRules') {
                if (!is_array($value) || count($value) > 100 || array_values($value) !== $value) {
                    return self::invalid_draft();
                }
                foreach ($value as $rule) {
                    if (!is_array($rule) || !$rule || array_filter($rule, static function ($v) { return !is_scalar($v); })) {
                        return self::invalid_draft();
                    }
                }
            } elseif ($key === 'bookingEnabled' || $key === 'sellProducts') {
                if (!in_array($value, [true, false, 0, 1, '0', '1'], true)) {
                    return self::invalid_draft();
                }
            } elseif (!is_string($value) && !(is_numeric($value) && in_array($key, [
                'yearsExperience', 'logoZoom', 'coverZoom', 'bookingDurationMinutes', 'bookingMaxDurationMinutes', 'bookingPrice',
            ], true))) {
                return self::invalid_draft();
            }
        }
        foreach (['logoZoom', 'coverZoom'] as $zoom) {
            if (isset($raw[$zoom]) && (!is_numeric($raw[$zoom]) || $raw[$zoom] < 1 || $raw[$zoom] > 2.5)) {
                return self::invalid_draft();
            }
        }
        if (isset($raw['coverFit']) && !in_array($raw['coverFit'], ['cover', 'contain', 'smart', 'manual-cover'], true)) {
            return self::invalid_draft();
        }
        if (isset($raw['tier']) && !in_array($raw['tier'], ['', 'free', 'classified'], true)) {
            return self::invalid_draft();
        }
        $clean = self::sanitize_server_draft_form($raw);
        if (!$clean || (isset($raw['bookingRateRules']) && count($clean['bookingRateRules']) !== count($raw['bookingRateRules']))) {
            return self::invalid_draft();
        }
        return $clean;
    }

    private static function request_digest($request, $form, $step)
    {
        $files = [];
        foreach ($request->get_file_params() as $name => $file) {
            foreach ((array) ($file['tmp_name'] ?? []) as $tmp) {
                if (is_string($tmp) && is_uploaded_file($tmp)) {
                    $files[$name][] = hash_file('sha256', $tmp);
                }
            }
        }
        ksort($form);
        return hash('sha256', wp_json_encode([$form, $step, $request->get_param('media'),
            $request->get_param('existingGallery'), $request->get_param('removeLogo'),
            $request->get_param('removeCover'), $files]));
    }

    public static function save_server_draft(WP_REST_Request $request)
    {
        $user = C767_REST_Auth::user_from_request($request);
        if (is_wp_error($user)) {
            return $user;
        }
        $owner = (int) $user->ID;
        $key = self::draft_key($request->get_param('clientDraftId'));
        $op = self::draft_key($request->get_param('operationId'));
        $base = self::revision($request->get_param('baseRevision'));
        $id = self::revision($request->get_param('listingId') ?? 0);
        $step = self::revision($request->get_param('step') ?? 1);
        if (!$key || $id < 0 || $step < 1 || $step > 4 || ($request->has_param('operationId') && !$op)) {
            return self::invalid_draft();
        }
        $form = self::validated_draft_form($request->get_param('form'));
        if (is_wp_error($form)) {
            return $form;
        }
        $digest = self::request_digest($request, $form, $step);
        return self::private_draft_response(C767_Draft_Sync::transaction(static function () use (
            $request, $owner, $id, $key, $step, $form, $base, $op, $digest
        ) {
            $row = C767_Draft_Sync::lock($owner, $key);
            if (is_wp_error($row)) {
                return $row;
            }
            if ($row->state !== 'open') {
                return C767_Draft_Sync::unavailable();
            }
            $post_id = $id ?: (int) $row->listing_id;
            if ($post_id) {
                $post = C767_Draft_Sync::owned_post($owner, $post_id);
                if (is_wp_error($post)) {
                    return $post;
                }
                if (!self::draft_editable($post) || (int) $row->listing_id !== $post_id
                    || get_post_meta($post_id, self::CLIENT_DRAFT_ID_META, true) !== $key) {
                    return C767_Draft_Sync::unavailable();
                }
                // A retry may observe its own accepted write, never acknowledge someone else's changes.
                if ($base + 1 === (int) $row->revision && $row->digest === $digest
                    && (($op && $op === $row->operation_id) || (!$id && $base === 0))) {
                    return self::snapshot($post, $row);
                }
                $checked = self::check_base($request, $post, $row);
                if (is_wp_error($checked) || ($op && $op === $row->operation_id)) {
                    return self::conflict($post, $row);
                }
                $stored = json_decode((string) get_post_meta($post_id, self::DRAFT_FORM_META, true), true);
                $form += is_array($stored) ? self::sanitize_server_draft_form($stored) : [];
            } elseif ($base !== 0) {
                return C767_Draft_Sync::unavailable();
            }

            $values = [
                'post_title' => trim($form['businessName'] ?? ($post->post_title ?? '')) ?: 'Untitled listing',
                'post_content' => $form['description'] ?? ($post->post_content ?? ''),
            ];
            if (!$post_id) {
                $post_id = wp_insert_post(wp_slash($values + [
                    'post_status' => 'draft', 'post_type' => 'listing', 'post_author' => $owner,
                    'meta_input' => [self::SUBMISSION_SETUP_META => 'awaiting_listing_details',
                        self::CLIENT_DRAFT_ID_META => $key],
                ]), true);
                if (is_wp_error($post_id) || !$post_id) {
                    return C767_Draft_Sync::failure();
                }
                C767_Draft_Sync::forget_cache($post_id);
                C767_Draft_Sync::put_meta($post_id, self::CLIENT_DRAFT_ID_META, $key);
                C767_Draft_Sync::put_meta($post_id, self::SUBMISSION_SETUP_META, 'awaiting_listing_details');
            } elseif ($values['post_title'] !== $post->post_title || $values['post_content'] !== $post->post_content) {
                $updated = wp_update_post(wp_slash($values + ['ID' => $post_id]), true);
                if (!$updated || is_wp_error($updated)) {
                    return C767_Draft_Sync::failure();
                }
            }
            // Plan choice is just a wizard field. Only final submission sets real tier/payment/category.
            $media = C767_Listing_Draft_Media::save($post_id, $request);
            if (is_wp_error($media)) {
                return $media;
            }
            $json = wp_json_encode($form);
            if (!$json) {
                return self::invalid_draft();
            }
            C767_Draft_Sync::put_meta($post_id, self::DRAFT_FORM_META, $json);
            C767_Draft_Sync::put_meta($post_id, self::DRAFT_STEP_META, $step);
            $saved = C767_Draft_Sync::advance($row, $post_id, 'open', $op, $digest);
            if (is_wp_error($saved)) {
                return $saved;
            }
            $current = C767_Draft_Sync::owned_post($owner, $post_id);
            if (is_wp_error($current) || !self::draft_editable($current)) {
                return C767_Draft_Sync::unavailable();
            }
            return self::snapshot($current, $row);
        }));
    }
}
