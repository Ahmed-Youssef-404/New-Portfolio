import { Send } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useUIStore } from "@/store/useUIStore"
import { ContactForm } from "@/components/features/ContactForm"

export function ContactModal() {
  const { isContactModalOpen, closeContactModal } = useUIStore()

  return (
    <Dialog
      open={isContactModalOpen}
      onOpenChange={(open) => !open && closeContactModal()}
    >
      <DialogContent className="w-[95%] sm:w-full max-w-xl bg-card border-border rounded-xl p-6 sm:p-8 max-h-[90vh] custom-scroll">
        <DialogHeader className="mb-2 text-left">
          <DialogTitle className="text-2xl font-bold flex items-center gap-2 tracking-tight">
            <Send className="text-primary w-5 h-5" />
            Get In Touch
          </DialogTitle>
          <DialogDescription>
            Have a question, project proposal, or opportunity? Send me a message and I'll get back to you soon.
          </DialogDescription>
        </DialogHeader>

        <ContactForm onSuccess={closeContactModal} />
      </DialogContent>
    </Dialog>
  )
}

