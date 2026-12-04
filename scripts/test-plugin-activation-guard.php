<?php
/**
 * Isolated WordPress plugin load checks.
 * Run with php scripts/test-plugin-activation-guard.php.
 */

if (PHP_SAPI !== 'cli') {
    exit(1);
}

function expect_condition($condition, $message)
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
}

$scenario = $argv[1] ?? null;
if ($scenario === null) {
    foreach (['normal-load', 'legacy-copy-loaded'] as $scenario) {
        // PHP constants/classes cannot be reset in-process. A child process
        // also turns an unexpected declaration fatal into a visible failure.
        $process = proc_open(
            [PHP_BINARY, __FILE__, $scenario],
            [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['redirect', 1]],
            $pipes
        );
        expect_condition(is_resource($process), 'Could not start the PHP child process.');
        fclose($pipes[0]);
        $output = stream_get_contents($pipes[1]);
        fclose($pipes[1]);
        $status = proc_close($process);
        if ($status !== 0) {
            fwrite(STDERR, $output);
            exit(1);
        }
        echo $output;
    }
    exit(0);
}

define('ABSPATH', __DIR__);
$actions = [];
$filters = [];
$activation = [];
$deactivation = [];

function plugin_dir_path($file)
{
    return dirname($file) . DIRECTORY_SEPARATOR;
}

function plugin_dir_url($file)
{
    return 'https://example.test/wp-content/plugins/' . basename(dirname($file)) . '/';
}

function add_action($name, $callback)
{
    $GLOBALS['actions'][] = [$name, $callback];
}

function add_filter($name, $callback)
{
    $GLOBALS['filters'][] = [$name, $callback];
}

function register_activation_hook($file, $callback)
{
    $GLOBALS['activation'][$file][] = $callback;
}

function register_deactivation_hook($file, $callback)
{
    $GLOBALS['deactivation'][$file][] = $callback;
}

function esc_html__($text, $domain)
{
    return htmlspecialchars($text, ENT_QUOTES, 'UTF-8');
}

class ActivationBlocked extends RuntimeException
{
    public $options;

    public function __construct($message, $options)
    {
        parent::__construct($message);
        $this->options = $options;
    }
}

function wp_die($message, $title = '', $options = [])
{
    throw new ActivationBlocked($message, $options);
}

$loader = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'connect767-cms' . DIRECTORY_SEPARATOR . 'connect767-cms.php';

if ($scenario === 'normal-load') {
    require $loader;
    expect_condition(C767_PLUGIN_FILE === $loader, 'The CMS registered the wrong plugin entry point.');
    expect_condition(class_exists('C767_Post_Types', false), 'The CMS did not load its modules.');
    expect_condition(in_array(['plugins_loaded', 'c767_init_plugin'], $actions, true), 'The CMS did not register its boot hook.');
    expect_condition(in_array(['allowed_redirect_hosts', 'c767_allow_frontend_redirect_host'], $filters, true), 'The CMS did not register its redirect filter.');
    expect_condition(($activation[$loader] ?? []) === ['c767_activate'], 'The CMS registered the wrong activation hook.');
    expect_condition(($deactivation[$loader] ?? []) === ['c767_deactivate'], 'The CMS registered the wrong deactivation hook.');

    $hooks = [$actions, $filters, $activation, $deactivation];
    require $loader;
    expect_condition([$actions, $filters, $activation, $deactivation] === $hooks, 'Requiring the same entry point again changed its hooks.');
} elseif ($scenario === 'legacy-copy-loaded') {
    // Represent an already loaded, unguarded 2.13.6 plugin from another folder.
    // The conflicting declaration below used to cause a fatal on second load.
    $legacy = dirname($loader) . '-old' . DIRECTORY_SEPARATOR . 'connect767-cms.php';
    define('C767_PLUGIN_FILE', $legacy);
    define('C767_VERSION', '2.13.6');
    function c767_frontend_url($path = '/')
    {
        return 'https://legacy.example.test' . $path;
    }
    function c767_init_plugin() {}
    function c767_activate() {}
    function c767_deactivate() {}

    add_action('plugins_loaded', 'c767_init_plugin');
    register_activation_hook($legacy, 'c767_activate');
    register_deactivation_hook($legacy, 'c767_deactivate');
    $original_hooks = [$actions, $filters, $deactivation];

    require $loader;
    expect_condition(C767_VERSION === '2.13.6' && C767_PLUGIN_FILE === $legacy, 'The guarded loader replaced the original CMS identity.');
    expect_condition(c767_frontend_url('/') === 'https://legacy.example.test/', 'The guarded loader replaced the original function.');
    expect_condition(!class_exists('C767_Post_Types', false), 'The duplicate booted CMS modules.');
    expect_condition([$actions, $filters, $deactivation] === $original_hooks, 'The duplicate altered the original CMS hooks.');
    expect_condition(($activation[$legacy] ?? []) === ['c767_activate'], 'The duplicate altered the original activation hook.');
    expect_condition(count($activation[$loader] ?? []) === 1, 'The duplicate did not register exactly one targeted activation refusal.');

    try {
        $activation[$loader][0]();
        throw new RuntimeException('Activating the duplicate did not stop.');
    } catch (ActivationBlocked $failure) {
        expect_condition(stripos($failure->getMessage(), 'already active') !== false, 'The admin message did not explain the active copy.');
        expect_condition(($failure->options['response'] ?? null) === 409, 'The activation refusal did not return a conflict response.');
    }
} else {
    throw new InvalidArgumentException('Unknown plugin smoke test scenario.');
}

echo "PASS: $scenario", PHP_EOL;
