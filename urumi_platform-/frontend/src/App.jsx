import { useEffect, useState } from "react";
import "./App.css";

const API = "http://localhost:3001";

export default function App() {
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Fetch stores from backend
  const fetchStores = async () => {
    const res = await fetch(`${API}/stores`);
    const data = await res.json();
    setStores(data);
  };

  useEffect(() => {
    fetchStores();
    const interval = setInterval(fetchStores, 3000);
    return () => clearInterval(interval);
  }, []);

  // Create store
  const createStore = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API}/stores`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to create store");
      }
    } catch (err) {
      setError("Network error: " + err.message);
    }
    setLoading(false);
  };

  // Delete store
  const deleteStore = async (id) => {
    await fetch(`${API}/stores/${id}`, { method: "DELETE" });
  };

  return (
    <div className="container">
      <h1>Urumi Store Dashboard</h1>

      {error && <p style={{ color: "red" }}>{error}</p>}

      <button onClick={createStore} disabled={loading}>
        {loading ? "Creating..." : "Create New Store"}
      </button>

      {stores.length === 0 && <p>No stores yet.</p>}

      <ul>
        {stores.map((store) => (
          <li key={store.id}>
            <b>{store.name}</b> —{" "}
            <span className={store.status.toLowerCase()}>
              {store.status}
            </span>
            <br />
            {store.error && (
              <span style={{ color: "red", fontSize: "0.9em" }}>
                Error: {store.error}
              </span>
            )}
            <br />
            {store.status === "Ready" && (
              <a href={store.url} target="_blank">
                Open Store
              </a>
            )}
            <br />
            <button onClick={() => deleteStore(store.id)}>Delete</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
