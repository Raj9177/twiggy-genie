"use client";
import { useState, type FormEvent } from "react";
import { useChat } from "@ai-sdk/react";

export default function GeniePage() {
  const [token, setToken] = useState("");
  const [input, setInput] = useState("");
  const { messages, sendMessage, status, error } = useChat();

  const isLoading = status === "submitted" || status === "streaming";

  async function mintDemoToken() {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";
    const res = await fetch(`${apiUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: ["peanuts"], city: "Bengaluru", budget: 500 }),
    });
    const data = await res.json();
    setToken(data.token);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!input.trim() || !token || isLoading) return;
    sendMessage({ text: input }, { body: { token } });
    setInput("");
  }

  return (
    <main className="mx-auto max-w-4xl p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
      <section className="md:col-span-2 flex flex-col h-[85vh] border rounded-lg p-4">
        <div className="flex justify-between items-center mb-3">
          <h1 className="text-xl font-bold">Twiggy Genie</h1>
          {!token && (
            <button onClick={mintDemoToken} className="px-3 py-1 bg-orange-500 text-white rounded text-sm">
              Start Demo Session
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto space-y-3 mb-4">
          {messages.map((m) => (
            <div key={m.id} className={`p-3 rounded ${m.role === "user" ? "bg-orange-50 ml-8" : "bg-gray-100 mr-8"}`}>
              <div className="text-xs font-semibold uppercase text-gray-500 mb-1">{m.role}</div>
              {m.parts.map((part, idx) => {
                if (part.type === "text") {
                  return (
                    <div key={idx} className="whitespace-pre-wrap text-sm">
                      {part.text}
                    </div>
                  );
                }
                if (part.type.startsWith("tool-") || part.type === "dynamic-tool") {
                  const toolName = "toolName" in part ? String(part.toolName) : part.type.replace("tool-", "");
                  return (
                    <div key={idx} className="mt-2 p-2 bg-white border rounded text-xs font-mono">
                      Tool: <b>{toolName}</b>
                    </div>
                  );
                }
                return null;
              })}
            </div>
          ))}
          {error && <div className="p-2 bg-red-100 text-red-700 rounded text-xs">Error: {error.message}</div>}
        </div>

        <form onSubmit={handleSubmit} className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={!token || isLoading}
            placeholder={token ? "Order something spicy under ₹300..." : "Click Start Demo Session first"}
            className="flex-1 border rounded px-3 py-2 text-sm"
          />
          <button type="submit" disabled={!token || isLoading} className="px-4 py-2 bg-black text-white rounded text-sm">
            {isLoading ? "..." : "Send"}
          </button>
        </form>
      </section>

      <aside className="border rounded-lg p-4 h-fit">
        <h2 className="font-bold mb-2">Session Profile</h2>
        <p className="text-xs text-gray-600 break-all">Token: {token || "Not connected"}</p>
        <p className="text-xs text-gray-500 mt-2">
          Ask Genie &quot;view my cart&quot; or &quot;preview order&quot; to inspect live cart state and totals.
        </p>
      </aside>
    </main>
  );
}