  };

  const startWork = async (requestId: string) => {
    setJobActionBusy(true); setError(""); setNotice("");
    try { await apiRequest(`/marketplace/requests/${requestId}/start-work`, { method: "POST" }, true); await loadMyJobs(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not start work."); }
    finally { setJobActionBusy(false); }
  };

  const changeWorkBreak = async (requestId: string, paused: boolean) => {
    setJobActionBusy(true); setError(""); setNotice("");