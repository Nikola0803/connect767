<?php defined('ABSPATH') || exit; ?>
<div class="wrap c767pay">
    <div class="cp-head">
        <div><div class="cp-brand">Connect767 <span>/</span> Finance</div><h1>Payments Dashboard</h1></div>
        <a class="cp-export" href="<?php echo esc_url($csv); ?>"><span class="dashicons dashicons-download" aria-hidden="true"></span> Export CSV</a>
    </div>
    <form class="cp-controls" method="get" action="<?php echo esc_url(admin_url('admin.php')); ?>">
        <input type="hidden" name="page" value="<?php echo esc_attr(self::PAGE); ?>">
        <select name="source" aria-label="Payment source"><option value="all">All sources</option>
            <?php foreach (self::SOURCES as $key=>$label) : ?>
                <option value="<?php echo esc_attr($key); ?>" <?php selected($key,$f['source']); ?>><?php echo esc_html($label); ?></option>
            <?php endforeach; ?>
        </select>
        <select name="mo" aria-label="Month"><option value="0">Full year</option>
            <?php for ($i=1;$i<=12;$i++) : ?>
                <option value="<?php echo $i; ?>" <?php selected($i,$f['mo']); ?>><?php echo esc_html(date('F',mktime(12,0,0,$i,1))); ?></option>
            <?php endfor; ?>
        </select>
        <select name="yr" aria-label="Year">
            <?php for ($y=(int) wp_date('Y');$y>=2000;$y--) : ?>
                <option <?php selected($y,$f['yr']); ?>><?php echo $y; ?></option>
            <?php endfor; ?>
        </select>
        <button type="submit">Apply filters</button>
    </form>
    <?php if (!function_exists('wc_get_orders')) : ?>
        <p class="cp-warning">WooCommerce is unavailable. Shop and Custom Uniform Studio figures are missing.</p>
    <?php endif; ?>
    <?php if ($data['missing']) : ?>
        <p class="cp-warning"><?php echo (int) $data['missing']; ?> paid records have missing amounts, missing fees or a different currency. USD totals exclude unavailable values and other currencies.</p>
    <?php endif; ?>
    <div class="cp-summary">
        <div><span>Connect767 revenue · USD</span>
            <strong><?php echo esc_html(self::money(array_sum($data['totals']))); ?></strong>
            <small><?php echo esc_html($period); ?> &nbsp; / &nbsp; <?php echo esc_html($data['count'] . ($data['count'] === 1 ? ' payment' : ' payments')); ?></small>
        </div>
        <div><span>Gross payments</span><b><?php echo esc_html(self::money($data['gross'])); ?></b></div>
        <div><span>Refunds</span><b><?php echo esc_html(self::money($data['refunds'])); ?></b></div>
    </div>
    <div class="cp-cards">
        <?php foreach ($channels as $key=>$label) : ?>
            <div class="cp-card cp-<?php echo esc_attr($key); ?>">
                <span class="dashicons dashicons-<?php echo esc_attr($icons[$key]); ?>" aria-hidden="true"></span>
                <span><?php echo esc_html($label); ?></span>
                <strong><?php echo esc_html(self::money($data['totals'][$key])); ?></strong>
            </div>
        <?php endforeach; ?>
    </div>
    <p class="cp-note">Revenue includes paid orders after recorded refunds and only the platform fees for bookings and vendor sales. Processing costs are not deducted.</p>
    <section class="cp-panel">
        <div class="cp-head"><h2>Transactions <span><?php echo (int) $total; ?></span></h2><span>Newest first · <?php echo esc_html(wp_timezone_string()); ?></span></div>
        <div class="cp-scroll" tabindex="0" role="region" aria-label="Payment transactions">
        <table>
            <thead><tr><?php foreach (['Date','Source','Payment reference','Status','Amount','Revenue'] as $column) : ?>
                <th scope="col"><?php echo esc_html($column); ?></th>
            <?php endforeach; ?></tr></thead>
            <tbody>
            <?php if (!$rows) : ?><tr><td colspan="6">No transactions for these filters.</td></tr><?php endif; ?>
            <?php foreach ($rows as $r) :
                $key = $r['channel'];
                $url = in_array($key, ['shop','uniform'],true) ? wc_get_order($r['id']) : null;
                $url = $url ? $url->get_edit_order_url() : get_edit_post_link($r['id'], 'raw');
                ?>
                <tr>
                    <td><?php echo esc_html(wp_date('M j, Y',$r['time'])); ?><small><?php echo esc_html($r['basis'].' · '.wp_date('g:i a',$r['time'])); ?></small></td>
                    <td><?php if ($url) : ?><a href="<?php echo esc_url($url); ?>"><?php echo esc_html($r['label']); ?></a><?php else : echo esc_html($r['label']); endif; ?>
                        <small><?php echo esc_html(self::SOURCES[$key]); ?></small></td>
                    <td><?php echo esc_html($r['provider'] ?: '—'); ?><small><?php echo esc_html($r['ref'] ?: '—'); ?></small></td>
                    <td><span class="cp-pill <?php echo $r['status']==='Paid' ? 'cp-paid' : ''; ?>"><?php echo esc_html($r['status']); ?></span></td>
                    <td><?php echo esc_html(self::money($r['amount'],$r['currency'])); ?>
                        <?php if ($r['refund']) : ?><small>Refund <?php echo esc_html(self::money($r['refund'],$r['currency'])); ?></small><?php endif; ?></td>
                    <td><?php echo esc_html(self::money($r['share'],$r['currency'])); ?></td>
                </tr>
            <?php endforeach; ?>
            </tbody>
        </table>
        </div>
        <?php if ($pages>1) : ?>
            <nav aria-label="Transactions pages"><?php echo wp_kses_post(paginate_links([
                'base'=>add_query_arg(['page'=>self::PAGE]+$f,admin_url('admin.php')).'&paged=%#%', 'format'=>'',
                'total'=>$pages,'current'=>$page, 'add_args'=>false,
            ])); ?></nav>
        <?php endif; ?>
    </section>
    <p class="cp-note">Dates marked “Created” use the record creation time when no payment date exists. Refunds adjust the original order period. A dash means the value was not recorded.</p>
</div>
