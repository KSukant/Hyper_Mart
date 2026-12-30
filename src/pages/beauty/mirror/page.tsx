import { useNavigate } from "react-router";
import { VirtualMirrorModal } from "@/features/tryon/VirtualMirrorModal";

export default function BeautyMirrorPage() {
  const navigate = useNavigate();
  return (
    <VirtualMirrorModal
      open
      standalone
      onClose={() => navigate("/category/beauty")}
    />
  );
}
