export interface ContactFormPayload {
    name: string;
    email: string;
    subject: string;
    message: string;
}

export interface SendMessageResponse {
    success: boolean;
    sheetSaved: boolean;
    telegramNotified: boolean;
    data?: string;
    error?: string;
}

export const sendMessage = async (
    formData: ContactFormPayload
): Promise<SendMessageResponse> => {
    const response = await fetch("/api/send-message", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify(formData),
    });

    let result: Partial<SendMessageResponse> | null = null;
    try {
        result = await response.json();
    } catch {
        result = null;
    }

    if (!response.ok || !result?.success || !result?.sheetSaved) {
        throw new Error(result?.error || "Failed to send message.");
    }

    return {
        success: true,
        sheetSaved: true,
        telegramNotified: Boolean(result.telegramNotified),
        data: result.data,
    };
};