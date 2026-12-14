import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { getNetworkSettings, saveNetworkSettings } from "../../data/network";
import Button from "../ui/Button";
import { useNetwork } from "./useNetwork";

const choices = [
  ["type", "Public profile type", [["business", "Business listing"], ["personal", "Personal or professional profile"]]],
  ["requests", "Who can send connection requests", [["everyone", "Any eligible professional profile"], ["followers", "Profiles I follow"], ["nobody", "No one"]]],
  ["lists", "Who can view follower and following lists", [["public", "Everyone"], ["connections", "My connections"], ["only_me", "Only me"]]],
];
const preferences = [
  ["notifyFollowers", "New followers"],
  ["notifyRequests", "New connection requests"],
  ["notifyAccepted", "Accepted connection requests"],
];

function SettingsField({ name, label, options, value, onChange, disabled }) {
  const id = useId();
  return <div>
    <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-foreground-900">{label}</label>
    <select id={id} name={name} value={value} onChange={onChange} disabled={disabled} className="min-h-11 w-full rounded-lg border border-background-300 bg-background-50 px-3 text-base text-foreground-900 focus-visible:outline-2 focus-visible:outline-primary-600 disabled:opacity-60">
      {options.map(([key, option]) => <option key={key} value={key}>{option}</option>)}
    </select>
  </div>;
}

export default function NetworkSettings() {
  const { actorId, profiles, ready, refreshIdentities } = useNetwork();
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!ready || !actorId) return undefined;
    let current = true;
    getNetworkSettings(actorId)
      .then((data) => { if (current) setSettings(data); })
      .catch((issue) => { if (current) setError(issue.message || "Network settings could not load."); });
    return () => { current = false; };
  }, [actorId, ready, refresh]);

  async function save(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const saved = await saveNetworkSettings(actorId, settings);
      setSettings(saved || settings);
      refreshIdentities();
      setNotice("Network settings saved.");
    } catch (issue) {
      setError(issue.message || "Network settings could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  function change(event) {
    const { name, value, checked, type } = event.target;
    setNotice("");
    setSettings((previous) => ({ ...previous, [name]: type === "checkbox" ? checked : value }));
  }

  if (!ready) return <p role="status" className="text-sm text-foreground-600">Loading your profiles…</p>;
  if (!actorId) return (
    <div className="space-y-2 rounded-xl border border-background-200 p-4 text-sm text-foreground-800">
      <p>Your private account can follow public profiles. Choose one of your published profiles to control its privacy and notifications.</p>
      {profiles.length === 0 && <Link to="/listings/submit" className="inline-flex min-h-11 items-center font-semibold text-primary-800 underline">Create a listing</Link>}
    </div>
  );
  if (!settings) return error ? (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700">
      {error}
      <Button type="button" variant="outline" className="min-h-11" onClick={() => { setError(""); setRefresh((value) => value + 1); }}>Retry</Button>
    </div>
  ) : <p role="status" className="text-sm text-foreground-600">Loading your network settings…</p>;

  return (
    <form onSubmit={save} className="max-w-3xl space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        {choices.map(([name, label, options]) => <SettingsField key={name} name={name} label={label} options={options} value={settings[name]} onChange={change} disabled={saving || (name === "requests" && settings.type !== "personal")} />)}
      </div>
      <fieldset className="rounded-xl border border-background-300 p-3">
        <legend className="px-1 text-sm font-semibold text-foreground-900">In-app notifications</legend>
        {preferences.map(([name, label]) => <label key={name} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-foreground-800">
          <input type="checkbox" name={name} checked={Boolean(settings[name])} onChange={change} disabled={saving} className="h-4 w-4 accent-primary-700" /> {label}
        </label>)}
        <p className="mt-1 text-sm text-foreground-600">Network email notifications are off.</p>
      </fieldset>
      {notice && <p role="status" className="text-sm text-primary-900">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <Button type="submit" className="min-h-11" disabled={saving}>{saving ? "Saving…" : "Save network settings"}</Button>
    </form>
  );
}
