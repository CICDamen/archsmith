import { createRoot } from "react-dom/client";

function Placeholder() {
  return <div className="p-4 text-slate-700">archsmith studio</div>;
}

createRoot(document.getElementById("root")!).render(<Placeholder />);
