import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMessageThread, getMessageThreads, sendMessage, startMessageThread } from "../data/repository";
import { useAuth } from "../hooks/useAuth";
import MessagesPage from "./MessagesPage";

vi.mock("../data/repository", () => ({
  getMessageThread: vi.fn(), getMessageThreads: vi.fn(), sendMessage: vi.fn(), startMessageThread: vi.fn(),
}));
vi.mock("../hooks/useAuth", () => ({ useAuth: vi.fn() }));

const threads = ["Harbour", "Hill"].map((otherParticipant, index) => ({
  id: index + 1, otherParticipant, listingSlug: otherParticipant.toLowerCase(), messages: [],
}));
const view = (entry = "/messages?thread=1") => <MemoryRouter initialEntries={[entry]}><MessagesPage /></MemoryRouter>;
const composer = () => screen.findByLabelText("Message");
const select = async (name) => {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(name) }));
  await screen.findByRole("heading", { name });
};
const type = async (value) => fireEvent.change(await composer(), { target: { value } });
const send = () => fireEvent.click(screen.getByLabelText("Send message"));

describe("conversation boundaries", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    useAuth.mockReturnValue({ isAuthenticated: true, email: "a@example.test" });
    getMessageThreads.mockResolvedValue(threads);
    getMessageThread.mockImplementation(async id => threads[Number(id) - 1]);
  });

  it("keeps drafts and PDFs with the recipient, including after Back, and drops them on account change", async () => {
    const page = render(view());
    await type("Harbour only");
    const file = new File(["sample"], "private.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Message attachments"), { target: { files: [file] } });
    fireEvent.click(screen.getByLabelText("Back to conversations"));
    await waitFor(() => expect(screen.queryByLabelText("Message")).toBeNull());
    await select("Hill");
    expect(await composer()).toHaveValue("");
    expect(screen.queryByText("private.pdf")).toBeNull();
    expect(screen.getByLabelText("Send message")).toBeDisabled();
    sendMessage.mockResolvedValue({ id: 9, mine: true, body: "Hill only" });
    await type("Hill only");
    send();
    await screen.findByText("Hill only", { selector: "p" });
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(2, "Hill only", []);
    await select("Harbour");
    expect(await composer()).toHaveValue("Harbour only");
    expect(screen.getByText("private.pdf")).toBeVisible();
    useAuth.mockReturnValue({ isAuthenticated: true, email: "other@example.test" });
    page.rerender(view());
    expect(await composer()).toHaveValue("");
    expect(screen.queryByText("private.pdf")).toBeNull();
  });

  it("ignores stale reads and a late reply after switching conversations", async () => {
    const read = Promise.withResolvers();
    getMessageThread.mockReturnValueOnce(read.promise);
    render(view());
    await select("Hill");
    await act(async () => read.resolve(threads[0]));
    expect(screen.getByRole("heading", { name: "Hill" })).toBeVisible();
    const reply = Promise.withResolvers();
    sendMessage.mockReturnValueOnce(reply.promise);
    await type("Hill only");
    send();
    await select("Harbour");
    await type("New draft");
    await act(async () => reply.resolve({ id: 10, body: "Hill only", mine: true }));
    expect(screen.queryByText("Hill only")).toBeNull();
    expect(await composer()).toHaveValue("New draft");
  });

  it("does not redirect to a newly created thread if the sender has switched", async () => {
    const created = Promise.withResolvers();
    startMessageThread.mockReturnValueOnce(created.promise);
    render(view("/messages?listing=other&title=Other"));
    await type("First message");
    send();
    await select("Hill");
    await act(async () => created.resolve({ id: 3 }));
    expect(screen.getByRole("heading", { name: "Hill" })).toBeVisible();
  });
});
